"use client";

import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { useState } from "react";
import {
  checkRoofCombination,
  combinationFunctionKeys,
  roofSurfaceKey,
  summarizeBuildingRoof,
} from "./roof-function-engine";
import { roofFunctionKeys } from "./roof-function-engine/rules";
import rules from "./roof-function-engine/rules.json";

const { functionMetadata } = rules;
const functionLabel = (key) => functionMetadata[key].label;
const percent = new Intl.NumberFormat("en", { style: "percent" });
const displayStatus = {
  incomplete: "Incomplete",
  "not-applicable": "Not applicable",
  within: "Within limit",
  exceeds: "Exceeds limit",
  excluded: "Excluded",
  feasible: "Feasible",
  weak: "Weak",
};

const combinationOptions = combinationFunctionKeys.map((key) => ({
  value: key,
  label: functionLabel(key),
}));

const warningDetails = {
  "missing-load-limit":
    "The building load check needs a building load-bearing limit.",
  "unresolved-aggregation":
    "Whole-roof suitability needs an aggregation method.",
  "unresolved-area-limits":
    "The combined area check needs approved area limits.",
};

function AssessmentSelect({ label, items, value, onValueChange, multiple }) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={onValueChange}
      multiple={multiple}
    >
      <SelectTrigger aria-label={label} className="assessment-select">
        <SelectValue
          maxLabels={2}
          placeholder={multiple ? "Choose at least two functions" : undefined}
        />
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
          combination,
          rule,
          missingInput,
          reason,
        } = warning;
        const location =
          ownerId === undefined
            ? `Building ${buildingId}`
            : `Building ${buildingId} · ${surfaceLabel(ownerId, geometryIndex, surfaceIndex)}`;
        const subject =
          combination?.map(functionLabel).join(" + ") ??
          (functionKey && functionLabel(functionKey));
        const detail =
          warningDetails[reason] ?? `The ${rule} rule needs ${missingInput}.`;
        return (
          <li key={JSON.stringify(warning)}>
            <strong>{subject ? `${location} · ${subject}` : location}</strong>
            <span>
              {detail}
              {reason === "disputed-default" &&
                " The workbook default is unresolved."}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function BuildingSummary({ building, surfaces, load }) {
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
        Building load check · {displayStatus[load.status]}
        {load.limit !== null &&
          ` · Limit ${load.limit} points · ${load.exceedances.length} exceedances`}
      </p>
      <WarningList warnings={[...summary.warnings, ...load.warnings]} />
    </section>
  );
}

function RuleEvidence({ requirement }) {
  const { attribute, unit, value, parameters, score } = requirement;
  return (
    <small>
      <code>{attribute}</code> {value === null ? "missing" : `${value} ${unit}`}
      {score !== null && ` → ${percent.format(score)}`}
      {parameters &&
        ` · Range ${parameters[0]}–${parameters[1]} ${unit} · Margins ${parameters[2]} below / ${parameters[3]} above`}
    </small>
  );
}

function SurfaceScores({ roof, loadChecks }) {
  return (
    <>
      <p>Roof type · {roof.roofType ?? "Unknown"}</p>
      <table>
        <thead>
          <tr>
            <th scope="col">Function</th>
            <th scope="col">Suitability</th>
            <th scope="col">Structural load</th>
          </tr>
        </thead>
        <tbody>
          {roofFunctionKeys.map((key) => {
            const { score, status, certainty, borderline, requirements } =
              roof.functions[key];
            const load = loadChecks[key];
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
                </td>
                <td>
                  {load.demand} points
                  <small>{displayStatus[load.status]}</small>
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

function CombinationCheck({ roof, buildingId, loadLimit }) {
  const [selected, setSelected] = useState([]);
  const result =
    selected.length >= 2 &&
    checkRoofCombination(roof, selected, { buildingId, loadLimit });
  return (
    <section>
      <h2>Check a combination</h2>
      <AssessmentSelect
        label="Functions for combination"
        items={combinationOptions}
        value={selected}
        onValueChange={setSelected}
        multiple
      />
      {result && (
        <div className="combination-result" aria-live="polite">
          <p>
            <strong>{displayStatus[result.status]}</strong>
          </p>
          {result.pairs.allowed ? (
            <p>Pair rules allow this combination.</p>
          ) : (
            <ul>
              {result.pairs.checks
                .filter(({ rule }) => rule === "no")
                .map(({ functions }) => (
                  <li key={functions.join("+")}>
                    {functions.map(functionLabel).join(" and ")} cannot share a
                    roof.
                  </li>
                ))}
            </ul>
          )}
          {result.layout && (
            <>
              <p>
                Minimum side-by-side share ·{" "}
                {result.layout.minimumSideSharePercent}%
              </p>
              {result.layout.shares && (
                <ul>
                  {Object.entries(result.layout.shares).map(([key, share]) => (
                    <li key={key}>
                      {functionLabel(key)} · {share}% coverage
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <p>
            Peak structural load ·{" "}
            {result.load.demand !== null && `${result.load.demand} points · `}
            {displayStatus[result.load.status]}
          </p>
          <p>
            Combined area check · {displayStatus[result.area.status]}
            {result.area.observedArea !== null &&
              ` · ${result.area.observedArea} m² observed`}
          </p>
          <WarningList warnings={result.warnings} />
        </div>
      )}
    </section>
  );
}

function BuildingAssessment({ assessment: { building, surfaces, load } }) {
  const [selected, setSelected] = useState(null);
  const items = surfaces.map((roof) => ({
    value: roofSurfaceKey(roof),
    label: surfaceLabel(roof.owner.id, roof.geometryIndex, roof.surfaceIndex),
  }));
  const selectedIndex =
    selected === null ? 0 : items.findIndex(({ value }) => value === selected);
  const roof = surfaces[selectedIndex];
  return (
    <>
      <BuildingSummary building={building} surfaces={surfaces} load={load} />
      {roof && (
        <>
          <section>
            <h2>Surface suitability</h2>
            <AssessmentSelect
              label="Roof surface"
              items={items}
              value={items[selectedIndex].value}
              onValueChange={setSelected}
            />
            <SurfaceScores
              roof={roof}
              loadChecks={load.checks[selectedIndex]}
            />
          </section>
          <CombinationCheck
            key={items[selectedIndex].value}
            roof={roof}
            buildingId={building.id}
            loadLimit={load.limit}
          />
        </>
      )}
    </>
  );
}

function AssessmentContent({ buildings }) {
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
      />
    </>
  );
}

export function RoofAssessment({ buildings }) {
  return (
    <Dialog>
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
          <AssessmentContent buildings={buildings} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
