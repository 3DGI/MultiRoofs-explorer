"use client";

import { bindDrag, dragThreshold } from "@ui-sdk/core";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroupLabel,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar";
import { MapIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { basemapStyles, defaultBasemapStyle } from "./map-config";

function readNavigation(map) {
  const zoom = map.getZoom();
  const tilt = Math.cos((map.getPitch() * Math.PI) / 180);
  const scale = Math.sqrt(tilt);
  return {
    canZoomIn: zoom < map.getMaxZoom(),
    canZoomOut: zoom > map.getMinZoom(true),
    compassTransform: `rotate(${-map.getRoll()}) scale(${1 / scale} ${scale}) rotate(${-map.getBearing()})`,
  };
}

export function MapNavigation({ viewer, onBasemapError }) {
  const { map } = viewer;
  const [navigation, setNavigation] = useState(() => readNavigation(map));
  const [labelsHidden, setLabelsHidden] = useState(false);
  const [basemapStyle, setBasemapStyle] = useState(defaultBasemapStyle);
  const basemapRequest = useRef(null);
  const stopDrag = useRef(null);

  useEffect(() => {
    function update() {
      const next = readNavigation(map);
      setNavigation((current) =>
        current.canZoomIn === next.canZoomIn &&
        current.canZoomOut === next.canZoomOut &&
        current.compassTransform === next.compassTransform
          ? current
          : next,
      );
    }

    map.on("move", update);
    map.on("resize", update);
    update();
    return () => {
      map.off("move", update);
      map.off("resize", update);
      stopDrag.current?.();
      basemapRequest.current?.abort();
    };
  }, [map]);

  async function changeBasemap(style) {
    basemapRequest.current?.abort();
    const request = new AbortController();
    basemapRequest.current = request;
    try {
      // VIMOC detaches its 3D layer for a style swap. Wait for the download first.
      const response = await fetch(basemapStyles[style].url, {
        signal: request.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const definition = await response.json();
      if (request.signal.aborted) return;
      viewer.setBasemapStyle(definition);
      setBasemapStyle(style);
    } catch (error) {
      if (!request.signal.aborted) onBasemapError(style, error);
    } finally {
      if (basemapRequest.current === request) basemapRequest.current = null;
    }
  }

  function startCompassDrag(event) {
    if (!event.isPrimary || event.button !== 0) return;
    stopDrag.current?.();
    const button = event.currentTarget;
    const { left, top, width, height } = button.getBoundingClientRect();
    const centerX = left + width / 2;
    const centerY = top + height / 2;
    let lastX = event.clientX;
    let lastY = event.clientY;

    stopDrag.current = bindDrag(button, event.nativeEvent, {
      threshold: dragThreshold,
      onMove({ x, y, event: pointerEvent }) {
        const offsetY = y - centerY;
        const angle = Math.atan2(
          (x - lastX) * offsetY,
          (x - centerX) * (lastX - centerX) + offsetY * offsetY,
        );
        map.jumpTo(
          {
            bearing: map.getBearing() + (angle * 180) / Math.PI,
            pitch: map.getPitch() - (y - lastY) * 0.5,
          },
          { originalEvent: pointerEvent },
        );
        lastX = x;
        lastY = y;
      },
      onEnd() {
        stopDrag.current = null;
      },
    });
  }

  return (
    <Menu>
      <Toolbar
        className="map-navigation"
        orientation="vertical"
        aria-label="Map navigation"
      >
        <ToolbarButton
          aria-label="Zoom in"
          title="Zoom in"
          disabled={!navigation.canZoomIn}
          onClick={(event) =>
            map.zoomIn({}, { originalEvent: event.nativeEvent })
          }
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
            <path d="M5 12h14M12 5v14" stroke="currentColor" strokeWidth="2" />
          </svg>
        </ToolbarButton>
        <ToolbarButton
          aria-label="Zoom out"
          title="Zoom out"
          disabled={!navigation.canZoomOut}
          onClick={(event) =>
            map.zoomOut({}, { originalEvent: event.nativeEvent })
          }
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
            <path d="M5 12h14" stroke="currentColor" strokeWidth="2" />
          </svg>
        </ToolbarButton>
        <ToolbarButton
          className="map-compass"
          aria-label="Reset north and tilt"
          title="Drag to rotate or tilt. Click to reset north and tilt."
          onPointerDown={startCompassDrag}
          onClick={(event) =>
            map.resetNorthPitch({}, { originalEvent: event.nativeEvent })
          }
        >
          <svg aria-hidden="true" viewBox="-12 -12 24 24">
            <g transform={navigation.compassTransform}>
              <path d="M0-9 5 0H-5Z" fill="currentColor" />
              <path d="M0 9 5 0H-5Z" fill="currentColor" opacity=".55" />
            </g>
          </svg>
        </ToolbarButton>
        <ToolbarButton
          render={<MenuTrigger />}
          className="basemap-trigger"
          aria-label="Basemap style"
          title={`Basemap style (${basemapStyle})`}
        >
          <MapIcon aria-hidden="true" />
        </ToolbarButton>
      </Toolbar>
      <MenuContent
        className="app-menu"
        aria-label="Basemap style"
        side="left"
        align="start"
        sideOffset={8}
      >
        <MenuRadioGroup value={basemapStyle} onValueChange={changeBasemap}>
          <MenuGroupLabel>Map style</MenuGroupLabel>
          {Object.entries(basemapStyles).map(([style, { palette }]) => (
            <MenuRadioItem key={style} value={style} closeOnSelect>
              <MenuItemIndicator keepMounted />
              {style}
              <span className="basemap-palette" aria-hidden="true">
                {palette.map((color) => (
                  <span key={color} style={{ backgroundColor: color }} />
                ))}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuCheckboxItem
          value="show-labels"
          checked={!labelsHidden}
          onCheckedChange={(visible) => {
            viewer.setLabelsHidden(!visible);
            setLabelsHidden(!visible);
          }}
        >
          <MenuItemIndicator keepMounted />
          Show map labels
        </MenuCheckboxItem>
      </MenuContent>
    </Menu>
  );
}

export function MapAttribution({ viewer }) {
  const credits = useRef(null);
  const [hasCredits, setHasCredits] = useState(false);

  useEffect(() => {
    const target = credits.current;
    function updateCredits() {
      const nodes = Array.from(viewer.attributionContent.childNodes, (node) =>
        node.cloneNode(true),
      );
      target.replaceChildren(...nodes);
      setHasCredits(nodes.length > 0);
    }
    const unsubscribe = viewer.on("attribution-change", updateCredits);
    updateCredits();
    return unsubscribe;
  }, [viewer]);

  return (
    <Collapsible className="map-attribution" hidden={!hasCredits}>
      <CollapsibleTrigger aria-label="Map attribution" title="Map attribution">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v6m0-10v2" />
        </svg>
      </CollapsibleTrigger>
      <CollapsiblePanel keepMounted>
        <div ref={credits} />
      </CollapsiblePanel>
    </Collapsible>
  );
}
