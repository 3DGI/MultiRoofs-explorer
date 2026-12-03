"use client";

import { createAgent, registerTools } from "@ui-sdk/react/agent";
import { Button } from "@ui-sdk/react/button";
import {
  createDialogController,
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress";
import {
  createToaster,
  Toast,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast";
import { useCallback, useEffect, useRef, useState } from "react";
import { AttributeColormap } from "./attribute-colormap";
import { MapAttribution, MapNavigation } from "./map-controls";
import { RoofAssessment } from "./roof-assessment";
import {
  evaluateRoofCombinations,
  evaluateRoofDataset,
  roofSurfaceKey,
} from "./roof-function-engine";
import { defaultRoofRules } from "./roof-function-engine/rules";

const roofStatusId = "roof-surface-status";

function hasFiles(event) {
  return event.dataTransfer?.types.includes("Files");
}

function waitForStagePaint() {
  return new Promise((resolve) => {
    const frame = requestAnimationFrame(() => {
      clearTimeout(timeout);
      setTimeout(resolve, 0);
    });
    // Animation frames can pause when the tab is hidden.
    const timeout = setTimeout(() => {
      cancelAnimationFrame(frame);
      resolve();
    }, 50);
  });
}

export default function Explorer() {
  const mapElement = useRef(null);
  const fileInput = useRef(null);
  const viewerRef = useRef(null);
  const importRequest = useRef(0);
  const [toast] = useState(() => createToaster({ duration: 5000 }));
  const [assessmentDialog] = useState(() => createDialogController());
  const [dragging, setDragging] = useState(false);
  const [model, setModel] = useState(null);
  const [loadingStage, setLoadingStage] = useState(null);

  useEffect(
    () => () => {
      importRequest.current += 1;
      viewerRef.current?.destroy();
      viewerRef.current = null;
      toast.dismiss();
    },
    [toast],
  );

  useEffect(() => {
    if (!document.modelContext?.registerTool) return;
    return registerTools(createAgent(), { allow: (step) => !step.confirm });
  }, []);

  const loadFile = useCallback(
    async (file) => {
      const request = ++importRequest.current;
      setLoadingStage({ request, message: "Reading file…" });

      async function showStage(message) {
        if (request !== importRequest.current) return;
        setLoadingStage((stage) =>
          stage?.request === request ? { request, message } : stage,
        );
        await waitForStagePaint();
      }

      try {
        const [dataset, { createMapViewer }] = await Promise.all([
          import("./cityjson").then(async ({ loadModel }) => {
            const dataset = await loadModel(file, showStage);
            await showStage("Preparing the map…");
            return dataset;
          }),
          import("./map-viewer"),
        ]);
        if (request !== importRequest.current) return;

        const roofAssessment = evaluateRoofDataset(dataset);
        const { surfaceCount, buildingCount } = roofAssessment;
        let viewer = viewerRef.current;
        if (viewer) {
          viewer.setData(dataset);
        } else {
          viewer = createMapViewer(mapElement.current, dataset);
          viewerRef.current = viewer;
        }
        viewer.fitToData();
        setModel({
          dataset,
          request,
          viewer,
          roofAssessment,
          roofRules: defaultRoofRules,
        });
        if (surfaceCount === 0) {
          toast.warning("No LoD2.2 roof surfaces found.", { id: roofStatusId });
        } else {
          const surfaces =
            surfaceCount === 1 ? "roof surface" : "roof surfaces";
          const buildings = buildingCount === 1 ? "building" : "buildings";
          toast.info(
            `${surfaceCount} ${surfaces} found across ${buildingCount} ${buildings}`,
            { id: roofStatusId },
          );
        }
      } catch (error) {
        if (request === importRequest.current) {
          toast.error(`Could not open ${file.name}`, {
            description:
              error instanceof Error
                ? error.message
                : "Unable to read the CityJSON file.",
          });
        }
      } finally {
        if (request === importRequest.current) setLoadingStage(null);
      }
    },
    [toast],
  );

  useEffect(() => {
    let depth = 0;

    function onDragEnter(event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDragging(true);
    }

    function onDragOver(event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    }

    function onDragLeave() {
      if (depth === 0) return;
      depth -= 1;
      if (depth === 0) setDragging(false);
    }

    function onDrop(event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);

      const { files } = event.dataTransfer;
      if (files.length > 1) {
        toast.warning("Drop one CityJSON file at a time.");
      } else if (files.length === 1) {
        void loadFile(files[0]);
      }
    }

    window.addEventListener("dragenter", onDragEnter, true);
    window.addEventListener("dragover", onDragOver, true);
    window.addEventListener("dragleave", onDragLeave, true);
    window.addEventListener("drop", onDrop, true);
    return () => {
      window.removeEventListener("dragenter", onDragEnter, true);
      window.removeEventListener("dragover", onDragOver, true);
      window.removeEventListener("dragleave", onDragLeave, true);
      window.removeEventListener("drop", onDrop, true);
    };
  }, [loadFile, toast]);

  function openFilePicker() {
    fileInput.current?.click();
  }

  function onFileChange(event) {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = "";
    if (file) void loadFile(file);
  }

  function onMenuAction(action) {
    if (action === "open") {
      openFilePicker();
      return;
    }
    if (action === "assessment") {
      assessmentDialog.open();
      return;
    }
    const viewer = viewerRef.current;
    if (action === "fit") {
      viewer?.fitToData();
    } else if (action === "remove") {
      importRequest.current += 1;
      viewer?.destroy();
      viewerRef.current = null;
      setModel(null);
      setLoadingStage(null);
      toast.dismiss(roofStatusId);
    }
  }

  function applyRoofRules(roofRules) {
    const dataset = { ...model.dataset };
    const roofAssessment = evaluateRoofDataset(dataset, {
      rules: roofRules,
    });
    setModel({
      ...model,
      dataset,
      roofAssessment,
      roofRules,
      combinations: null,
    });
  }

  async function calculateCombinations() {
    const { roofAssessment, roofRules } = model;
    await waitForStagePaint();
    const combinations = new Map(
      roofAssessment.surfaces.map((roof) => [
        roofSurfaceKey(roof),
        evaluateRoofCombinations(roof, roofRules),
      ]),
    );
    setModel((current) =>
      current?.roofAssessment === roofAssessment
        ? { ...current, combinations }
        : current,
    );
  }

  return (
    <main className="explorer">
      <div className="map-pane" ref={mapElement} inert={!model} />

      <div className="app-heading">
        <Menu onAction={onMenuAction}>
          <MenuTrigger className="brand-button">
            <span className="menu-icon" aria-hidden="true" />
            <span>MultiRoofs</span>
          </MenuTrigger>
          <MenuContent className="app-menu" align="start" sideOffset={8}>
            <MenuItem
              value="open"
              data-agent-confirm="Choose a CityJSON file from your device"
            >
              Open CityJSON…
            </MenuItem>
            {model && (
              <>
                <MenuItem value="fit">Zoom to model</MenuItem>
                <MenuItem value="remove">Remove model</MenuItem>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>Debug</MenuGroupLabel>
                  <MenuItem value="assessment">Roof assessment</MenuItem>
                </MenuGroup>
              </>
            )}
          </MenuContent>
        </Menu>
        {model && (
          <RoofAssessment
            key={model.request}
            controller={assessmentDialog}
            buildings={model.roofAssessment.buildings}
            surfaceCount={model.roofAssessment.surfaceCount}
            appliedRules={model.roofRules}
            onApplyRules={applyRoofRules}
            combinations={model.combinations}
            onCalculateCombinations={calculateCombinations}
            onOpenChange={(open) => {
              if (open) toast.dismiss(roofStatusId);
            }}
          />
        )}
      </div>

      {model && (
        <>
          <MapNavigation viewer={model.viewer} />
          <AttributeColormap
            key={model.request}
            dataset={model.dataset}
            layer={model.viewer.cityLayer}
            roofBuildings={model.roofAssessment.buildings}
            feasibilityThreshold={model.roofRules.feasibilityThreshold}
          />
          <div className="map-footer">
            <MapAttribution viewer={model.viewer} />
          </div>
        </>
      )}

      <input
        ref={fileInput}
        type="file"
        accept=".city.json,.city.jsonl"
        aria-label="CityJSON file"
        hidden
        onChange={onFileChange}
      />

      {!model && (
        <div className="landing">
          <div className="file-status">
            <p className="file-message">
              Drop a CityJSON file anywhere in this window.
            </p>
            <Button
              className="file-button"
              onClick={openFilePicker}
              data-agent-confirm="Choose a CityJSON file from your device"
            >
              Browse files
            </Button>
          </div>
        </div>
      )}

      <Dialog open={loadingStage !== null} dismissible={false}>
        <DialogBackdrop />
        <DialogContent className="import-dialog">
          <DialogTitle>Loading CityJSON</DialogTitle>
          <DialogDescription aria-live="polite">
            {loadingStage?.message}
          </DialogDescription>
          <Progress aria-label="CityJSON import progress">
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
        </DialogContent>
      </Dialog>

      <ToastRegion
        toaster={toast}
        aria-label="Map notifications"
        className="map-toasts"
        side="top"
        align="center"
      >
        {(item) => (
          <Toast>
            <ToastTitle />
            {item.description && <ToastDescription />}
            <ToastClose aria-label="Dismiss notification" />
          </Toast>
        )}
      </ToastRegion>

      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <span>Drop to open CityJSON</span>
        </div>
      )}
    </main>
  );
}
