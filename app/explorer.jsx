"use client";

import { createAgent, registerTools } from "@ui-sdk/react/agent";
import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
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
import { summarizeRoofSurfaces } from "./roof-function-engine";

const roofStatusId = "roof-surface-status";

function hasFiles(event) {
  return event.dataTransfer?.types.includes("Files");
}

export default function Explorer() {
  const mapElement = useRef(null);
  const fileInput = useRef(null);
  const viewerRef = useRef(null);
  const importRequest = useRef(0);
  const [toast] = useState(() => createToaster({ duration: Infinity }));
  const [mapViewer, setMapViewer] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [model, setModel] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let disposed = false;
    let viewer;
    viewerRef.current = import("./map-viewer")
      .then(({ createMapViewer }) => {
        if (disposed) return null;
        viewer = createMapViewer(mapElement.current);
        setMapViewer(viewer);
        return viewer;
      })
      .catch(() => {
        if (!disposed) {
          toast.error("The map could not start", {
            description: "Reload the page in a browser with WebGL support.",
          });
        }
        return null;
      });

    return () => {
      disposed = true;
      importRequest.current += 1;
      viewerRef.current = null;
      toast.dismiss();
      viewer?.destroy();
    };
  }, [toast]);

  useEffect(() => {
    if (!document.modelContext?.registerTool) return;
    return registerTools(createAgent(), { allow: (step) => !step.confirm });
  }, []);

  const loadFile = useCallback(
    async (file) => {
      const request = ++importRequest.current;
      setLoading(true);

      try {
        const [viewer, dataset] = await Promise.all([
          viewerRef.current,
          import("./cityjson").then(({ loadModel }) => loadModel(file)),
        ]);
        if (request !== importRequest.current || !viewer) return;
        const { surfaceCount, buildingCount } = summarizeRoofSurfaces(dataset);
        viewer.setData(dataset);
        viewer.fitToData();
        setModel({ dataset, request });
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
        if (request === importRequest.current) setLoading(false);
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
    } else if (action === "fit") {
      mapViewer?.fitToData();
    } else if (action === "remove") {
      importRequest.current += 1;
      mapViewer?.setData(null);
      viewer?.cityLayer.setAttributeColors(null);
      setModel(null);
      setLoading(false);
      toast.dismiss(roofStatusId);
    }
  }

  return (
    <main className="explorer">
      <div className="map-pane" ref={mapElement} />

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
              </>
            )}
          </MenuContent>
        </Menu>
      </div>

      {mapViewer && <MapNavigation map={mapViewer.map} />}

      {model && (
        <AttributeColormap
          key={model.request}
          dataset={model.dataset}
          layer={mapViewer.cityLayer}
        />
      )}

      <input
        ref={fileInput}
        type="file"
        accept=".city.json"
        aria-label="CityJSON file"
        hidden
        onChange={onFileChange}
      />

      <div className="map-footer">
        {!model && (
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
        )}
        {mapViewer && <MapAttribution viewer={mapViewer} />}
      </div>

      <Dialog open={loading} dismissible={false}>
        <DialogBackdrop />
        <DialogContent className="import-dialog">
          <DialogTitle>Loading CityJSON</DialogTitle>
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
