"use client";

import { bindDrag, dragThreshold } from "@ui-sdk/core";
import { Button } from "@ui-sdk/react/button";
import {
  ColorPicker,
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPickerInput,
  ColorPickerSlider,
  ColorPickerSliderThumb,
} from "@ui-sdk/react/color-picker";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectTrigger,
} from "@ui-sdk/react/select";
import {
  Slider,
  SliderControl,
  SliderThumb,
  SliderTrack,
} from "@ui-sdk/react/slider";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Toggle } from "@ui-sdk/react/toggle";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import {
  createTreeController,
  Tree,
  TreeGroup,
  TreeItem,
  TreeItemIndicator,
  TreeItemLabel,
} from "@ui-sdk/react/tree";
import {
  ArrowLeftRight,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Layers,
  Shuffle,
  Warehouse,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  collectAttributeFields,
  collectAttributeValues,
  collectSurfaceAttributeValues,
} from "vimoc/cityjson-core/attributes";
import {
  ATTRIBUTE_COLOR_BIN_COUNT,
  analyzeAttributeValues,
  attributeColorState,
  CATEGORICAL_COLORMAP_GROUPS,
  CONTINUOUS_COLORMAP_GROUPS,
  colorizeAttributeAnalysis,
  DEFAULT_ATTRIBUTE_COLOR_MAP_ID,
  DEFAULT_CATEGORICAL_COLOR_MAP_ID,
  formatColorMapName,
  getColorMapPreviewBackground,
  getContinuousAttributeColorMapColors,
} from "vimoc/colors";
import { defaultModelColors, missingAttributeColor } from "./model-colors";
import { rooftopStyleByColour } from "./roof-function-colormaps";
import { defaultRoofRules } from "./roof-function-engine/rules";

const formatBound = new Intl.NumberFormat("en", {
  maximumSignificantDigits: 5,
  useGrouping: false,
});
const formatSmallOrLargeBound = new Intl.NumberFormat("en", {
  maximumSignificantDigits: 4,
  notation: "scientific",
});

function formatValue(value) {
  const magnitude = Math.abs(value);
  return magnitude >= 100000 || (magnitude > 0 && magnitude < 0.001)
    ? formatSmallOrLargeBound.format(value)
    : formatBound.format(value);
}

const displayMode = { kind: "best" };
const rooftopFunctionAttribute = "+rooftop-function";
const rooftopFunctionGroup = "rooftop-function";
const scopeLabels = {
  [rooftopFunctionGroup]: "Rooftop function capacities",
  object: "Object attributes",
  surface: "Surface attributes",
};
const groupIcons = {
  [rooftopFunctionGroup]: Warehouse,
  object: Box,
  surface: Layers,
};
const rangeSteps = 1000;
const fullRange = [0, rangeSteps];
const defaultRandomColors = { seed: 0, overrides: {} };

const compactMenuQuery = "(max-width: 32rem)";

function subscribeToCompactMenu(onChange) {
  const media = window.matchMedia(compactMenuQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function isCompactMenu() {
  return window.matchMedia(compactMenuQuery).matches;
}

function isCompactMenuOnServer() {
  return false;
}

function rooftopFunctionEntries(dataset) {
  return collectSurfaceAttributeValues(
    dataset,
    rooftopFunctionAttribute,
    displayMode,
  );
}

function isFunctionMap(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fieldGroups(dataset) {
  const keys = collectAttributeFields(dataset, displayMode);
  const functionKeys = new Set();
  if (keys.surface.includes(rooftopFunctionAttribute)) {
    for (const [, scores] of rooftopFunctionEntries(dataset)) {
      if (!isFunctionMap(scores)) continue;
      for (const key of Object.keys(scores)) functionKeys.add(key);
    }
  }
  const { functionMetadata } = defaultRoofRules;
  const functionFields = Array.from(functionKeys, (key) => {
    const metadata = Object.hasOwn(functionMetadata, key)
      ? functionMetadata[key]
      : undefined;
    const style = rooftopStyleByColour.get(metadata?.colour);
    return {
      key,
      scope: "surface",
      value: `${rooftopFunctionGroup}/${key}`,
      label: metadata?.label ?? key,
      rooftopFunction: true,
      defaultPalette: style?.palette,
      accentColor: style?.accent,
    };
  });
  if (functionFields.length) {
    keys.surface = keys.surface.filter(
      (key) => key !== rooftopFunctionAttribute,
    );
  }
  const fieldsByScope = Object.entries(keys).map(([scope, names]) => [
    scope,
    names.map((key) => ({
      key,
      scope,
      value: `${scope}/${key}`,
      label: keys[scope === "object" ? "surface" : "object"].includes(key)
        ? `${key} (${scope})`
        : key,
    })),
  ]);
  return [[rooftopFunctionGroup, functionFields], ...fieldsByScope]
    .filter(([, fields]) => fields.length)
    .map(([value, children]) => ({
      value,
      label: scopeLabels[value],
      children,
    }));
}

function* fieldEntries(dataset, field) {
  const { scope, key, rooftopFunction } = field;
  if (rooftopFunction) {
    for (const [surfaceKey, scores] of rooftopFunctionEntries(dataset)) {
      const score =
        isFunctionMap(scores) && Object.hasOwn(scores, key)
          ? scores[key]
          : null;
      yield [
        surfaceKey,
        Number.isFinite(score) && score >= 0 && score <= 1 ? score : null,
      ];
    }
  } else if (scope === "surface") {
    yield* collectSurfaceAttributeValues(dataset, key, displayMode);
  } else {
    yield* collectAttributeValues(dataset, key, true, displayMode);
  }
}

function filterLoadBearingColors(model, dataset, roofBuildings, functionKey) {
  const passing = new Set();
  for (const { building, loadBearingCapacity } of roofBuildings) {
    if (loadBearingCapacity.checks[functionKey]?.status === "within") {
      passing.add(building.id);
    }
  }
  const features = [];
  for (const feature of dataset.features) {
    const objects = feature.objects.filter((object) => {
      if (object.type === "Building") return passing.has(object.id);
      if (object.type !== "BuildingPart") return false;
      return object.parentIds.includes(feature.rootObjectId)
        ? passing.has(feature.rootObjectId)
        : object.parentIds.some((parent) => passing.has(parent));
    });
    if (!objects.some((object) => object.geometries.length)) continue;
    features.push(
      objects.length === feature.objects.length
        ? feature
        : { ...feature, objects },
    );
  }
  const valuesByObjectKey = Object.create(null);
  for (const [key] of rooftopFunctionEntries({ ...dataset, features })) {
    const value = model.valuesByObjectKey[key];
    if (value !== undefined) valuesByObjectKey[key] = value;
  }
  return { ...model, valuesByObjectKey };
}

function withCapacityDomain(analysis) {
  const binCount = ATTRIBUTE_COLOR_BIN_COUNT;
  const bins = Array.from({ length: binCount }, (_, index) => ({
    start: index / binCount,
    end: (index + 1) / binCount,
    count: 0,
  }));
  for (const score of analysis.values) {
    const index = Math.max(
      0,
      Math.min(Math.floor(score * binCount), binCount - 1),
    );
    bins[index].count++;
  }
  return { ...analysis, dataMin: 0, dataMax: 1, bins };
}

function filterCapacityBand(model, band, threshold) {
  const valuesByObjectKey = Object.create(null);
  for (const [key, capacity] of Object.entries(model.valuesByObjectKey)) {
    if (
      capacity > 0 &&
      (band === "weak" ? capacity < threshold : capacity >= threshold)
    ) {
      valuesByObjectKey[key] = capacity;
    }
  }
  return { ...model, valuesByObjectKey };
}

function reverseCategoryColors(model) {
  const { categories, valuesByObjectKey } = model;
  const reversed = categories.map((category, index) => ({
    ...category,
    color: categories[categories.length - 1 - index].color,
  }));
  return {
    ...model,
    categories: reversed,
    directColorsByObjectKey: Object.fromEntries(
      Object.entries(valuesByObjectKey).map(([key, index]) => [
        key,
        reversed[index].color,
      ]),
    ),
  };
}

function valueAt(model, step) {
  const fraction = step / rangeSteps;
  return model.dataMin * (1 - fraction) + model.dataMax * fraction;
}

function rampBackground(colors, range) {
  const [min, max] = range;
  const stops = colors.map((color, index) => {
    const position = min + ((max - min) * index) / (colors.length - 1);
    return `${color} ${(100 * position) / rangeSteps}%`;
  });
  return `linear-gradient(var(--ramp-direction), ${stops.join(", ")})`;
}

function palettePreview(model, colors) {
  if (model.kind === "continuous") return rampBackground(colors, fullRange);

  const samples = model.categories.slice(0, 8);
  if (samples.length === 1) return samples[0].color;

  const bands = samples.map(({ color }, index) => {
    const start = (100 * index) / samples.length;
    const end = (100 * (index + 1)) / samples.length;
    return `${color} ${start}% ${end}%`;
  });
  return `linear-gradient(var(--ramp-direction), ${bands.join(", ")})`;
}

function ColorSwatch({ color }) {
  return (
    <i
      className="legend-swatch"
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
}

const hoverBandWidth = 6;

function chartScale(chart) {
  const { left, width } = chart.getBoundingClientRect();
  const rtl = getComputedStyle(chart).direction === "rtl";
  return {
    width,
    positionAt(clientX) {
      const fraction = Math.max(0, Math.min((clientX - left) / width, 1));
      return rtl ? 1 - fraction : fraction;
    },
  };
}

function bandValues(model, band) {
  return (
    band && {
      min: valueAt(model, band[0] * rangeSteps),
      max: valueAt(model, band[1] * rangeSteps),
    }
  );
}

function BandLabel({ position, children }) {
  return (
    <span
      className="colormap-band-label"
      style={{ "--band-position": `${100 * position}%` }}
    >
      {children}
    </span>
  );
}

function HistogramRamp({ model, colors, range, activeBand }) {
  const maxCount = Math.max(1, ...model.bins.map((bin) => bin.count));
  return (
    <>
      <span className="histogram">
        {model.bins.map((bin) => (
          <span
            key={bin.start}
            title={`${formatBound.format(bin.start)}–${formatBound.format(bin.end)} (${bin.count})`}
            style={{ height: `${(100 * bin.count) / maxCount}%` }}
          />
        ))}
      </span>
      <span
        className="color-ramp"
        data-muted={activeBand ? "" : undefined}
        style={{
          "--ramp-background":
            model.dataMin === model.dataMax
              ? colors[0]
              : rampBackground(colors, range),
          ...(activeBand && {
            "--ramp-muted-color": missingAttributeColor,
            "--ramp-band-start": `${100 * activeBand[0]}%`,
            "--ramp-band-end": `${100 * activeBand[1]}%`,
          }),
        }}
      />
    </>
  );
}

function ColorBand({ from, to }) {
  return (
    <span
      className="colormap-band"
      style={{
        insetInlineStart: `${100 * from}%`,
        width: `${100 * (to - from)}%`,
      }}
      aria-hidden="true"
    />
  );
}

function ColorBandChart({ model, colors, range, layer, band, onBandChange }) {
  const stopDrag = useRef(null);
  const [hover, setHover] = useState(null);
  const [draft, setDraft] = useState(null);

  useEffect(() => () => stopDrag.current?.(), []);

  const selected = draft ?? band;
  const activeBand = selected ?? hover?.band;
  const hoverPosition = hover?.position ?? null;
  const [from, to] = selected ?? [hoverPosition, hoverPosition];
  const constant = model.dataMin === model.dataMax;
  const values = from === null ? null : bandValues(model, [from, to]);
  const showBounds = selected && !constant;
  const separatedLabels = showBounds && to - from >= 0.35;

  function preview(selection) {
    layer.previewColorMapBand(bandValues(model, selection));
  }

  function moveHover(event) {
    if (stopDrag.current || band || event.pointerType === "touch") return;
    const { width, positionAt } = chartScale(event.currentTarget);
    if (!width) return;
    const position = positionAt(event.clientX);
    const radius = hoverBandWidth / (2 * width);
    const hoverBand = [
      Math.max(0, position - radius),
      Math.min(1, position + radius),
    ];
    setHover({ position, band: hoverBand });
    preview(hoverBand);
  }

  function leaveHover() {
    if (stopDrag.current || band) return;
    setHover(null);
    preview(null);
  }

  function startBandDrag(event) {
    if (!event.isPrimary || event.button !== 0 || stopDrag.current) return;
    const chart = event.currentTarget;
    const { width, positionAt } = chartScale(chart);
    if (!width) return;
    const origin = positionAt(event.clientX);
    let nextBand = null;
    stopDrag.current = bindDrag(chart, event.nativeEvent, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onStart() {
        setHover(null);
      },
      onMove({ x }) {
        const position = positionAt(x);
        nextBand =
          position === origin
            ? null
            : [Math.min(origin, position), Math.max(origin, position)];
        setDraft(nextBand);
        preview(nextBand ?? band);
      },
      onEnd(_event, canceled) {
        stopDrag.current = null;
        setHover(null);
        setDraft(null);
        if (!canceled) onBandChange(nextBand);
        preview(canceled ? band : nextBand);
      },
    });
  }

  return (
    <Button
      className="continuous-chart"
      aria-label="Clear color band"
      aria-description="Drag across the chart to select a range. Click to clear it."
      onPointerDown={startBandDrag}
      onPointerMove={moveHover}
      onPointerLeave={leaveHover}
      onClick={(event) => {
        if (event.detail !== 0) return;
        setHover(null);
        onBandChange(null);
        preview(null);
      }}
    >
      <HistogramRamp
        model={model}
        colors={colors}
        range={range}
        activeBand={activeBand}
      />
      {values && (
        <>
          {selected ? (
            <ColorBand from={from} to={to} />
          ) : (
            <span
              className="colormap-hover"
              style={{ insetInlineStart: `${100 * from}%` }}
              aria-hidden="true"
            />
          )}
          {separatedLabels ? (
            <>
              <BandLabel position={from}>{formatValue(values.min)}</BandLabel>
              <BandLabel position={to}>{formatValue(values.max)}</BandLabel>
            </>
          ) : (
            <BandLabel position={(from + to) / 2}>
              {showBounds
                ? `${formatValue(values.min)} – ${formatValue(values.max)}`
                : formatValue(values.min)}
            </BandLabel>
          )}
        </>
      )}
    </Button>
  );
}

function RoofCapacityLegend({ model, colors, threshold, band, onBandChange }) {
  const activeBand =
    band === "weak"
      ? [0, threshold]
      : band === "feasible"
        ? [threshold, 1]
        : null;
  const cutoff = formatValue(threshold);
  return (
    <figure
      className="continuous-legend roof-capacity-legend"
      aria-label="Value distribution"
      style={{ "--capacity-threshold": `${100 * threshold}%` }}
    >
      <div className="roof-capacity-plot">
        <HistogramRamp
          model={model}
          colors={colors}
          range={fullRange}
          activeBand={activeBand}
        />
        {activeBand && <ColorBand from={activeBand[0]} to={activeBand[1]} />}
        <span className="roof-capacity-threshold" aria-hidden="true" />
        {!model.continuousCount && (
          <span className="roof-capacity-empty">No values</span>
        )}
        <div className="roof-capacity-bands">
          <Toggle
            pressed={band === "weak"}
            onPressedChange={(pressed) => onBandChange(pressed ? "weak" : null)}
            aria-description={`Scores greater than 0 and below ${cutoff}`}
          >
            <span>Weak</span>
          </Toggle>
          <Toggle
            pressed={band === "feasible"}
            onPressedChange={(pressed) =>
              onBandChange(pressed ? "feasible" : null)
            }
            aria-description={`Scores from ${cutoff} to 1, above 0`}
          >
            <span>Feasible</span>
          </Toggle>
        </div>
      </div>
      <div className="roof-capacity-ticks">
        <span>0</span>
        <span className="roof-capacity-cutoff">{cutoff}</span>
        <span>1</span>
      </div>
    </figure>
  );
}

function ContinuousLegend({
  model,
  colors,
  range,
  layer,
  band,
  onBandChange,
  onRangeChange,
}) {
  if (!model.continuousCount) {
    return <p className="colormap-empty">No values</p>;
  }
  const constant = model.dataMin === model.dataMax;
  const formatStep = (step) => formatValue(valueAt(model, step));
  const [min, max] = range;
  const labelsClose = max - min < rangeSteps / 5;

  return (
    <figure className="continuous-legend" aria-label="Value distribution">
      <div className="continuous-plot">
        <ColorBandChart
          key={`${min}:${max}:${colors.join(",")}`}
          model={model}
          colors={colors}
          range={range}
          layer={layer}
          band={band}
          onBandChange={onBandChange}
        />
        {!constant && (
          <Slider
            className="domain-slider"
            aria-label="Mapped range"
            orientation="horizontal"
            min={0}
            max={rangeSteps}
            minStepsBetweenThumbs={1}
            format={formatStep}
            value={range}
            onValueChange={onRangeChange}
          >
            <SliderControl>
              <SliderTrack>
                <SliderThumb index={0} aria-label="Mapped minimum" />
                <SliderThumb index={1} aria-label="Mapped maximum" />
              </SliderTrack>
            </SliderControl>
          </Slider>
        )}
        <div className="range-labels" data-close={labelsClose || undefined}>
          {!constant && (
            <span
              title="Mapped minimum"
              style={{ "--range-position": `${(100 * min) / rangeSteps}%` }}
            >
              {formatStep(min)}
            </span>
          )}
          <span
            title="Mapped maximum"
            style={{
              "--range-position": `${constant ? 0 : (100 * max) / rangeSteps}%`,
            }}
          >
            {formatStep(max)}
          </span>
        </div>
      </div>
      {model.missingCount > 0 && (
        <figcaption className="missing-values">
          <ColorSwatch color={missingAttributeColor} />
          {model.missingCount} missing
        </figcaption>
      )}
    </figure>
  );
}

function CategoryColor({ category, onColorChange }) {
  if (!onColorChange) return <ColorSwatch color={category.color} />;

  const label = `Color for ${category.label}`;
  return (
    <Popover>
      <PopoverTrigger
        className="swatch-button"
        aria-label={label}
        title={label}
      >
        <ColorSwatch color={category.color} />
      </PopoverTrigger>
      <PopoverContent
        className="category-color-editor"
        side="right"
        align="start"
        sideOffset={8}
      >
        <PopoverTitle>{label}</PopoverTitle>
        <ColorPicker
          aria-label={label}
          defaultValue={category.color}
          format="hex"
          onValueCommit={(hex) => {
            // CityJSON colormaps use opaque colors.
            onColorChange(hex.slice(0, 7));
          }}
        >
          <ColorPickerArea>
            <ColorPickerAreaThumb />
          </ColorPickerArea>
          <ColorPickerSlider channel="hue">
            <ColorPickerSliderThumb />
          </ColorPickerSlider>
          <ColorPickerInput aria-label="Hex color" />
        </ColorPicker>
        <PopoverClose>Done</PopoverClose>
      </PopoverContent>
    </Popover>
  );
}

function CategoryLegend({ model, onCategoryColorChange }) {
  const maxCount = model.categories.reduce(
    (max, category) => Math.max(max, category.count),
    model.missingCount,
  );
  return (
    <figure className="category-legend" aria-label="Category colors">
      <ul className="category-list">
        {model.categories.map((category) => (
          <li key={category.key}>
            <CategoryColor
              category={category}
              onColorChange={
                onCategoryColorChange &&
                ((color) => onCategoryColorChange(category.index, color))
              }
            />
            <span className="category-label" title={category.label}>
              {category.label}
            </span>
            <CategoryCount count={category.count} maxCount={maxCount} />
          </li>
        ))}
        {model.missingCount > 0 && (
          <li>
            <ColorSwatch color={missingAttributeColor} />
            <span className="category-label">Missing</span>
            <CategoryCount count={model.missingCount} maxCount={maxCount} />
          </li>
        )}
      </ul>
    </figure>
  );
}

function CategoryCount({ count, maxCount }) {
  return (
    <>
      <span className="count-track" aria-hidden="true">
        <span style={{ width: `${(100 * count) / maxCount}%` }} />
      </span>
      <span className="category-count">{count}</span>
    </>
  );
}

function renderFieldItem(item) {
  return (
    <TreeItem key={item.value} value={item.value}>
      <TreeItemLabel>
        {item.accentColor && <ColorSwatch color={item.accentColor} />}
        {item.label}
      </TreeItemLabel>
    </TreeItem>
  );
}

function AttributeFieldPicker({ groups, field, onFieldChange, trigger }) {
  const compactMenu = useSyncExternalStore(
    subscribeToCompactMenu,
    isCompactMenu,
    isCompactMenuOnServer,
  );
  const FieldChevron = compactMenu ? ChevronUp : ChevronRight;
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState([rooftopFunctionGroup]);
  const [query, setQuery] = useState("");
  const searchInput = useRef(null);
  const [tree] = useState(createTreeController);
  const fields = useMemo(
    () => groups.flatMap((group) => group.children),
    [groups],
  );
  const searchTerm = query.trim().toLowerCase();
  const results = searchTerm
    ? fields.filter(
        ({ key, label }) =>
          label.toLowerCase().includes(searchTerm) ||
          key.toLowerCase().includes(searchTerm),
      )
    : null;

  function changeOpen(nextOpen) {
    setOpen(nextOpen);
    if (!nextOpen) setQuery("");
  }

  function chooseField(value) {
    const nextField = fields.find((item) => item.value === value);
    if (!nextField) return;
    onFieldChange(nextField);
    changeOpen(false);
  }

  function searchKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && results?.length) {
      event.preventDefault();
      chooseField(results[0].value);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      tree.focus(
        (event.key === "ArrowDown" ? results?.[0] : results?.at(-1))?.value,
      );
    }
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        ref={trigger}
        aria-label="Color by attribute"
        className="field-selector"
      >
        <span
          className="field-selection"
          data-placeholder={field ? undefined : ""}
          data-rooftop-function={field?.rooftopFunction ? "" : undefined}
        >
          {field?.label ?? "Choose a rooftop function"}
          {field?.rooftopFunction && " capacity"}
        </span>
        <FieldChevron aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        className="attribute-menu"
        side={compactMenu ? "top" : "right"}
        align={compactMenu ? "start" : "end"}
        sideOffset={8}
        initialFocus={() => searchInput.current}
      >
        {results?.length === 0 ? (
          <output className="attribute-search-empty">
            No matching attributes.
          </output>
        ) : (
          <Tree
            aria-label="Coloring options"
            controller={tree}
            items={results ?? groups}
            mode="single"
            activation="manual"
            value={field?.value ?? null}
            onValueChange={chooseField}
            onAction={(value) => {
              if (value === field?.value) changeOpen(false);
            }}
            expanded={expanded}
            onExpandedChange={setExpanded}
            expandOnPress
          >
            {results
              ? results.map(renderFieldItem)
              : groups.map((group) => {
                  const Icon = groupIcons[group.value];
                  return (
                    <TreeItem key={group.value} value={group.value}>
                      <TreeItemLabel>
                        <Icon aria-hidden="true" />
                        {group.label}
                        <TreeItemIndicator />
                      </TreeItemLabel>
                      <TreeGroup>
                        {group.children.map(renderFieldItem)}
                      </TreeGroup>
                    </TreeItem>
                  );
                })}
          </Tree>
        )}
        <Input
          ref={searchInput}
          aria-label="Search attributes"
          placeholder="Search attributes…"
          value={query}
          onValueChange={setQuery}
          onKeyDown={searchKeyDown}
        />
      </PopoverContent>
    </Popover>
  );
}

export function AttributeColormap({
  dataset,
  layer,
  roofBuildings,
  feasibilityThreshold,
}) {
  const groups = useMemo(() => fieldGroups(dataset), [dataset]);
  const [field, setField] = useState(null);
  const [capacityBand, setCapacityBand] = useState(null);
  const [loadBearingOnly, setLoadBearingOnly] = useState(false);
  const fieldTrigger = useRef(null);
  const [palettes, setPalettes] = useState({});
  const [reversals, setReversals] = useState({});
  const [ranges, setRanges] = useState({});
  const [bands, setBands] = useState({});
  const [randomSettings, setRandomSettings] = useState({});
  const rooftopFunction = field?.rooftopFunction;
  const rooftopFunctionKey = rooftopFunction ? field.key : null;
  const analysis = useMemo(() => {
    if (!field) return null;
    const result = analyzeAttributeValues(
      field.key,
      fieldEntries(dataset, field),
    );
    return field.rooftopFunction ? withCapacityDomain(result) : result;
  }, [dataset, field]);
  const kind = analysis?.kind;
  const scope = field?.scope;
  const palette =
    (rooftopFunction ? field.defaultPalette : palettes[kind]) ??
    (kind === "categorical"
      ? DEFAULT_CATEGORICAL_COLOR_MAP_ID
      : DEFAULT_ATTRIBUTE_COLOR_MAP_ID);
  const reversed =
    !rooftopFunction && palette !== "random" && Boolean(reversals[kind]);
  const range = rooftopFunction
    ? fullRange
    : (ranges[field?.value] ?? fullRange);
  const band = rooftopFunction ? null : (bands[field?.value] ?? null);
  const random = randomSettings[field?.value] ?? defaultRandomColors;
  const colors = useMemo(() => {
    const stops = getContinuousAttributeColorMapColors(palette);
    return kind === "continuous" && reversed ? stops.toReversed() : stops;
  }, [kind, palette, reversed]);
  const model = useMemo(() => {
    const next = colorizeAttributeAnalysis(
      analysis,
      palette,
      colors,
      random.seed,
      random.overrides,
    );
    return next?.kind === "categorical" && reversed
      ? reverseCategoryColors(next)
      : next;
  }, [analysis, palette, colors, reversed, random]);
  const loadBearingModel = useMemo(
    () =>
      model && rooftopFunctionKey
        ? filterLoadBearingColors(
            model,
            dataset,
            roofBuildings,
            rooftopFunctionKey,
          )
        : model,
    [model, dataset, roofBuildings, rooftopFunctionKey],
  );
  const [unrestrictedColors, loadBearingColors] = useMemo(() => {
    if (!model || !rooftopFunction || !capacityBand)
      return [model, loadBearingModel];
    return [
      filterCapacityBand(model, capacityBand, feasibilityThreshold),
      filterCapacityBand(loadBearingModel, capacityBand, feasibilityThreshold),
    ];
  }, [
    model,
    loadBearingModel,
    rooftopFunction,
    capacityBand,
    feasibilityThreshold,
  ]);
  const mapColorModel = loadBearingOnly
    ? loadBearingColors
    : unrestrictedColors;
  useEffect(() => {
    if (!mapColorModel) {
      layer.setAttributeColors(defaultModelColors);
      return;
    }
    const state = attributeColorState(mapColorModel, scope, colors);
    state.missingColor = missingAttributeColor;
    if (mapColorModel.kind === "continuous") {
      state.domainMin = valueAt(mapColorModel, range[0]);
      state.domainMax = valueAt(mapColorModel, range[1]);
    }
    layer.setAttributeColors(state);
    if (mapColorModel.kind === "continuous" && band) {
      layer.previewColorMapBand(bandValues(mapColorModel, band));
    }
  }, [layer, mapColorModel, scope, colors, range, band]);
  if (!groups.length) return null;
  const palettesForField =
    kind === "categorical"
      ? CATEGORICAL_COLORMAP_GROUPS
      : CONTINUOUS_COLORMAP_GROUPS;
  const editable = kind === "categorical" && palette === "random";

  function changeCategoryColor(index, color) {
    const key = model.categories[index].key;
    setRandomSettings((current) => ({
      ...current,
      [field.value]: {
        ...random,
        overrides: { ...random.overrides, [key]: color },
      },
    }));
  }

  return (
    <section
      className="attribute-colormap"
      aria-label="Attribute coloring"
      data-rooftop-function={rooftopFunction ? "" : undefined}
      style={{ "--roof-chart-accent": field?.accentColor }}
    >
      {model && rooftopFunction && (
        <>
          <RoofCapacityLegend
            model={model}
            colors={colors}
            threshold={feasibilityThreshold}
            band={capacityBand}
            onBandChange={setCapacityBand}
          />
          <Field className="roof-load-filter">
            <FieldLabel>Load-bearing check</FieldLabel>
            <Switch
              checked={loadBearingOnly}
              onCheckedChange={setLoadBearingOnly}
            >
              <SwitchThumb />
            </Switch>
          </Field>
        </>
      )}
      {model &&
        !rooftopFunction &&
        (model.kind === "continuous" ? (
          <ContinuousLegend
            key={field.value}
            model={model}
            colors={colors}
            layer={layer}
            range={range}
            band={band}
            onBandChange={(value) =>
              setBands((current) => ({ ...current, [field.value]: value }))
            }
            onRangeChange={(value) =>
              setRanges((current) => ({ ...current, [field.value]: value }))
            }
          />
        ) : (
          <CategoryLegend
            model={model}
            onCategoryColorChange={editable ? changeCategoryColor : undefined}
          />
        ))}
      {model && !rooftopFunction && (
        <div className="colormap-settings">
          <p className="colormap-label" aria-hidden="true">
            Colormap
          </p>
          <Toolbar className="colormap-actions" aria-label="Colormap controls">
            <Select
              value={palette}
              onValueChange={(value) =>
                value &&
                setPalettes((current) => ({
                  ...current,
                  [kind]: value,
                }))
              }
            >
              <ToolbarButton
                render={<SelectTrigger />}
                className="palette-trigger"
                aria-label="Color palette"
                title={`Color palette (${formatColorMapName(palette)})`}
              >
                <span
                  className="palette-sample"
                  style={{ background: palettePreview(model, colors) }}
                  aria-hidden="true"
                />
                <span className="palette-name">
                  {formatColorMapName(palette)}
                </span>
                <ChevronDown className="palette-chevron" aria-hidden="true" />
              </ToolbarButton>
              <SelectContent
                className="colormap-menu"
                side="top"
                align="start"
                sideOffset={6}
              >
                {palettesForField.map((group) => (
                  <SelectGroup key={group.label}>
                    <SelectGroupLabel>{group.label}</SelectGroupLabel>
                    {group.options.map((id) => (
                      <SelectItem key={id} value={id}>
                        <span
                          className="palette-sample"
                          style={{
                            background:
                              getColorMapPreviewBackground(id) ?? undefined,
                          }}
                        />
                        {formatColorMapName(id)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
            {editable ? (
              <ToolbarButton
                className="palette-action"
                title="Randomize category colors"
                aria-label="Randomize category colors"
                onClick={() =>
                  setRandomSettings((current) => ({
                    ...current,
                    [field.value]: { seed: random.seed + 1, overrides: {} },
                  }))
                }
              >
                <Shuffle aria-hidden="true" />
              </ToolbarButton>
            ) : (
              <Toggle
                className="palette-action"
                aria-label="Reverse colormap"
                title="Reverse colormap"
                pressed={reversed}
                onPressedChange={(pressed) =>
                  setReversals((current) => ({
                    ...current,
                    [kind]: pressed,
                  }))
                }
              >
                <ArrowLeftRight aria-hidden="true" />
              </Toggle>
            )}
          </Toolbar>
        </div>
      )}
      <div className="attribute-colormap-fields">
        <Button
          className="clear-colormap"
          aria-label="Clear colormap"
          title="Clear colormap"
          disabled={!field}
          onClick={() => {
            fieldTrigger.current?.focus();
            setField(null);
          }}
        >
          <X aria-hidden="true" />
        </Button>
        <AttributeFieldPicker
          groups={groups}
          field={field}
          onFieldChange={setField}
          trigger={fieldTrigger}
        />
      </div>
    </section>
  );
}
