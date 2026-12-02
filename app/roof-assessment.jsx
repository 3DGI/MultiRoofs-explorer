"use client";

import { Button } from "@ui-sdk/react/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  NumberInput,
  NumberInputControl,
  NumberInputGroup,
} from "@ui-sdk/react/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { useState } from "react";
import { roofSurfaceKey, summarizeBuildingRoof } from "./roof-function-engine";
import {
  isTrapezoid,
  roofFunctionKeys,
  defaultRoofRules as rules,
} from "./roof-function-engine/rules";

const { functionMetadata } = rules;
const functionLabel = (key) => functionMetadata[key].label;
const percent = new Intl.NumberFormat("en", { style: "percent" });
const displayStatus = {
  incomplete: "Incomplete",
  within: "Within limit",
  exceeds: "Exceeds limit",
};

const functionOptions = roofFunctionKeys.map((key) => ({
  value: key,
  label: functionLabel(key),
}));
const parameterLabels = [
  "Lower cutoff",
  "Lower bound",
  "Upper bound",
  "Upper cutoff",
];

const warningDetails = {
  "missing-load-bearing-capacity":
    "The building’s load-bearing capacity is unknown.",
  "unresolved-aggregation":
    "Whole-roof suitability needs an aggregation method.",
};

function AssessmentSelect({ label, items, value, onValueChange, required }) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next, details) => {
        if (required && next === null) details.cancel();
        else onValueChange(next, details);
      }}
      required={required}
    >
      <SelectTrigger aria-label={label} className="assessment-select">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="assessment-options">
        {items.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
            <SelectItemIndicator />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TrapezoidParameters({ criterion, unit, points, onChange }) {
  return (
    <fieldset className="assessment-criterion">
      <legend>
        {criterion} ({unit})
      </legend>
      <div className="assessment-parameters">
        {parameterLabels.map((label, index) => (
          <Field key={label}>
            <FieldLabel>
              <span className="sr-only">{criterion} </span>
              {label}
            </FieldLabel>
            <NumberInput
              value={points[index]}
              step={0.01}
              format={{ useGrouping: false, maximumFractionDigits: 2 }}
              onValueChange={(value) => onChange(index, value)}
            >
              <NumberInputGroup>
                <NumberInputControl />
              </NumberInputGroup>
            </NumberInput>
          </Field>
        ))}
      </div>
    </fieldset>
  );
}

function TrapezoidEditor({ appliedRules, onApply }) {
  const [selectedFunction, setSelectedFunction] = useState(roofFunctionKeys[0]);
  const [draft, setDraft] = useState(appliedRules);
  const [feedback, setFeedback] = useState(null);
  const surfaceCriteria = Object.entries(draft.criteria).filter(
    ([, rule]) => rule.source.scope === "RoofSurface",
  );

  function updateParameter(criterion, parameterIndex, value) {
    setDraft((current) => {
      const rule = current.criteria[criterion];
      const points = rule.trapezoids[selectedFunction].slice();
      points[parameterIndex] = value;
      return {
        ...current,
        criteria: {
          ...current.criteria,
          [criterion]: {
            ...rule,
            trapezoids: { ...rule.trapezoids, [selectedFunction]: points },
          },
        },
      };
    });
    setFeedback(null);
  }

  function applyParameters(event) {
    event.preventDefault();
    for (const [, rule] of surfaceCriteria) {
      for (const key of rule.appliesTo) {
        if (!isTrapezoid(rule.trapezoids[key])) {
          setSelectedFunction(key);
          setFeedback({
            error: true,
            text: `${functionLabel(key)} · ${rule.label}. Enter four numbers in ascending order, allowing equal values.`,
          });
          return;
        }
      }
    }
    onApply(draft);
    setFeedback({ text: "Assessment recalculated." });
  }

  return (
    <section className="assessment-rules">
      <h2>Trapezoid parameters</h2>
      <p>
        Each criterion scores 100% within its bounds and tapers toward zero at
        its outer cutoffs.
      </p>
      <form onSubmit={applyParameters}>
        <div className="assessment-rule-selectors">
          <Field>
            <FieldLabel>Rooftop function</FieldLabel>
            <AssessmentSelect
              items={functionOptions}
              value={selectedFunction}
              onValueChange={setSelectedFunction}
              required
            />
          </Field>
        </div>
        {surfaceCriteria
          .filter(([, rule]) => rule.appliesTo.includes(selectedFunction))
          .map(([criterion, rule]) => (
            <TrapezoidParameters
              key={criterion}
              criterion={rule.label}
              unit={rule.unit}
              points={rule.trapezoids[selectedFunction]}
              onChange={(parameterIndex, value) =>
                updateParameter(criterion, parameterIndex, value)
              }
            />
          ))}
        <div className="assessment-rule-actions">
          <Button type="submit" disabled={draft === appliedRules}>
            Apply parameters
          </Button>
          <Button
            disabled={draft === rules && appliedRules === rules}
            onClick={() => {
              if (appliedRules !== rules) onApply(rules);
              setDraft(rules);
              setFeedback({ text: "Default parameters restored." });
            }}
          >
            Restore defaults
          </Button>
        </div>
        <div
          aria-live="polite"
          className={feedback?.error ? "assessment-rule-error" : undefined}
        >
          {feedback?.text}
        </div>
      </form>
    </section>
  );
}

function surfaceLabel(ownerId, geometryIndex, surfaceIndex) {
  return `${ownerId} · Geometry ${geometryIndex} · Surface ${surfaceIndex}`;
}

function WarningList({ warnings }) {
  if (!warnings.length) return null;
  return (
    <ul className="assessment-warnings" aria-label="Assessment warnings">
      {warnings.map((warning) => {
        const {
          buildingId,
          ownerId,
          geometryIndex,
          surfaceIndex,
          functionKey,
          rule,
          missingInput,
          reason,
          detail,
        } = warning;
        const location =
          ownerId === undefined
            ? `Building ${buildingId}`
            : `Building ${buildingId} · ${surfaceLabel(ownerId, geometryIndex, surfaceIndex)}`;
        const subject = functionKey && functionLabel(functionKey);
        return (
          <li key={JSON.stringify(warning)}>
            <strong>{subject ? `${location} · ${subject}` : location}</strong>
            <span>
              {detail ??
                warningDetails[reason] ??
                `The ${rule} rule needs ${missingInput}.`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function BuildingSummary({ building, surfaces, loadBearingCapacity }) {
  const summary = summarizeBuildingRoof(building.id, surfaces);
  return (
    <section>
      <h2>Building summary</h2>
      {summary.status === "empty" ? (
        <p>No LoD2.2 roof surfaces.</p>
      ) : (
        <>
          <p>
            {summary.surfaceCount}{" "}
            {summary.surfaceCount === 1 ? "roof surface" : "roof surfaces"}.
            Whole-roof suitability is incomplete.
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">Function</th>
                <th scope="col">Surface counts by status</th>
              </tr>
            </thead>
            <tbody>
              {roofFunctionKeys.map((key) => (
                <tr key={key}>
                  <th scope="row">{functionLabel(key)}</th>
                  <td>
                    {Object.entries(summary.functions[key])
                      .filter(([, count]) => count > 0)
                      .map(
                        ([status, count]) =>
                          `${count} ${displayStatus[status] ?? status}`,
                      )
                      .join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p>
        Building load-bearing capacity ·{" "}
        {displayStatus[loadBearingCapacity.status]}
        {loadBearingCapacity.availableCapacity !== null &&
          ` · Available ${loadBearingCapacity.availableCapacity} points · ${loadBearingCapacity.exceedances.length} exceedances`}
      </p>
      <WarningList
        warnings={[...summary.warnings, ...loadBearingCapacity.warnings]}
      />
    </section>
  );
}

function RuleEvidence({ requirement }) {
  const { attribute, unit, value, trapezoid, score } = requirement;
  const [lowerCutoff, lowerBound, upperBound, upperCutoff] = trapezoid;
  return (
    <small>
      <code>{attribute}</code> {value === null ? "missing" : `${value} ${unit}`}
      {score !== null && ` → ${percent.format(score)}`}
      {` · Range ${lowerBound}–${upperBound} ${unit} · Cutoffs ${lowerCutoff}–${upperCutoff}`}
    </small>
  );
}

function SurfaceScores({ roof, loadBearingCapacityChecks }) {
  return (
    <>
      <table>
        <thead>
          <tr>
            <th scope="col">Function</th>
            <th scope="col">Suitability</th>
            <th scope="col">Required load-bearing capacity</th>
          </tr>
        </thead>
        <tbody>
          {roofFunctionKeys.map((key) => {
            const {
              score,
              status,
              certainty,
              borderline,
              requirements,
              preferences,
            } = roof.functions[key];
            const capacityCheck = loadBearingCapacityChecks[key];
            return (
              <tr key={key}>
                <th scope="row">{functionLabel(key)}</th>
                <td>
                  {displayStatus[status] ?? status}
                  {score !== null && ` · ${percent.format(score)}`}
                  {borderline && " · Borderline"}
                  {certainty !== null && (
                    <small>{percent.format(certainty)} certainty</small>
                  )}
                  {requirements.map((requirement) => (
                    <RuleEvidence
                      key={requirement.attribute}
                      requirement={requirement}
                    />
                  ))}
                  {preferences
                    .filter(({ score }) => score !== null)
                    .map(({ name, value, score, unit }) => (
                      <small key={name}>
                        {name} · {String(value)}
                        {unit && ` ${unit}`} → {percent.format(score)}
                      </small>
                    ))}
                </td>
                <td>
                  {capacityCheck.requiredCapacity} points
                  <small>{displayStatus[capacityCheck.status]}</small>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <WarningList warnings={roof.warnings} />
    </>
  );
}

function CombinationScores({ scores, options }) {
  return (
    <Collapsible>
      <CollapsibleTrigger>Combination results</CollapsibleTrigger>
      <CollapsiblePanel>
        <table aria-label="Roof combination results">
          <thead>
            <tr>
              <th scope="col">Combination</th>
              <th scope="col">Suitability</th>
            </tr>
          </thead>
          <tbody>
            {options.map(({ id, label, layout }) => {
              const { score, status, certainty, borderline } = scores[id];
              return (
                <tr key={id}>
                  <th scope="row">
                    {id} · {label}
                    <small>{layout}</small>
                  </th>
                  <td>
                    {status}
                    {score !== null && ` · ${percent.format(score)}`}
                    {borderline && " · Borderline"}
                    <small>{percent.format(certainty)} certainty</small>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function BuildingAssessment({
  assessment: { building, surfaces, loadBearingCapacity },
  combinations,
  combinationOptions,
}) {
  const [selected, setSelected] = useState(null);
  const items = surfaces.map((roof) => ({
    value: roofSurfaceKey(roof),
    label: surfaceLabel(roof.owner.id, roof.geometryIndex, roof.surfaceIndex),
  }));
  const selectedIndex =
    selected === null ? 0 : items.findIndex(({ value }) => value === selected);
  const roof = surfaces[selectedIndex];
  const combinationScores = combinations?.get(items[selectedIndex]?.value);
  return (
    <>
      <BuildingSummary
        building={building}
        surfaces={surfaces}
        loadBearingCapacity={loadBearingCapacity}
      />
      {roof && (
        <section>
          <h2>Surface suitability</h2>
          <AssessmentSelect
            label="Roof surface"
            items={items}
            value={items[selectedIndex].value}
            onValueChange={setSelected}
          />
          {combinationScores && (
            <CombinationScores
              scores={combinationScores}
              options={combinationOptions}
            />
          )}
          <SurfaceScores
            roof={roof}
            loadBearingCapacityChecks={loadBearingCapacity.checks}
          />
        </section>
      )}
    </>
  );
}

function AssessmentContent({ buildings, combinations, combinationOptions }) {
  const [selected, setSelected] = useState(null);
  if (!buildings.length) return <p>No LoD2.2 roof surfaces.</p>;
  const assessment =
    buildings.find(({ building }) => building.id === selected) ??
    buildings.find(({ surfaces }) => surfaces.length > 0) ??
    buildings[0];
  return (
    <>
      <AssessmentSelect
        label="Building"
        items={buildings.map(({ building }) => ({
          value: building.id,
          label: `Building ${building.id}`,
        }))}
        value={assessment.building.id}
        onValueChange={setSelected}
      />
      <BuildingAssessment
        key={assessment.building.id}
        assessment={assessment}
        combinations={combinations}
        combinationOptions={combinationOptions}
      />
    </>
  );
}

export function RoofAssessment({
  buildings,
  surfaceCount,
  appliedRules,
  onApplyRules,
  combinations,
  onCalculateCombinations,
  onOpenChange,
}) {
  const combinationOptions = appliedRules.combinations;
  return (
    <Dialog onOpenChange={onOpenChange}>
      <DialogTrigger className="assessment-trigger">
        Roof assessment
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="roof-assessment" initialFocus="content">
        <header>
          <DialogTitle>Roof assessment</DialogTitle>
          <DialogClose>Close</DialogClose>
        </header>
        <div className="assessment-body">
          {surfaceCount > 0 && combinationOptions?.length > 0 && (
            <div className="assessment-combination-actions">
              <Button
                disabled={Boolean(combinations)}
                focusableWhenDisabled
                onClick={onCalculateCombinations}
                pendingAnnouncement="Calculating combinations"
                render={(props, { pending, error }) => (
                  <button {...props}>
                    {pending
                      ? "Calculating combinations…"
                      : error
                        ? "Retry combination calculation"
                        : "Calculate combinations"}
                  </button>
                )}
              />
              <output>
                {combinations &&
                  `Combinations calculated for ${surfaceCount} ${surfaceCount === 1 ? "roof surface" : "roof surfaces"}.`}
              </output>
            </div>
          )}
          <TrapezoidEditor appliedRules={appliedRules} onApply={onApplyRules} />
          <AssessmentContent
            buildings={buildings}
            combinations={combinations}
            combinationOptions={combinationOptions}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
