import { AmbientLight, HemisphereLight } from "three";
import { MapCityJsonViewer } from "vimoc/maplibre/cityjson";
import { basemapStyleUrls, defaultBasemapStyle, terrain } from "./map-config";
import { defaultModelColors } from "./model-colors";

class MultiRoofsMapViewer extends MapCityJsonViewer {
  #labelsHidden = false;
  #labelLayerVisibility = new Map();

  setLabelsHidden(hidden) {
    this.#labelsHidden = hidden;
    if (hidden) {
      this.#hideLabelLayers();
      return;
    }
    for (const [id, visibility] of this.#labelLayerVisibility) {
      if (this.map.getLayer(id)) {
        this.map.setLayoutProperty(id, "visibility", visibility);
      }
    }
    this.#labelLayerVisibility.clear();
  }

  onStyleLoad() {
    super.onStyleLoad();
    this.#labelLayerVisibility.clear();
    if (this.#labelsHidden) this.#hideLabelLayers();
  }

  #hideLabelLayers() {
    for (const layer of this.map.getStyle()?.layers ?? []) {
      if (layer.type !== "symbol" || !layer.layout?.["text-field"]) continue;
      const { visibility } = layer.layout;
      if (visibility === "none") continue;
      this.#labelLayerVisibility.set(layer.id, visibility);
      this.map.setLayoutProperty(layer.id, "visibility", "none");
    }
  }

  refreshAttributionControl() {
    if (!this.map) return;
    this.attributionObserver?.disconnect();
    this.attributionControl?.onRemove();
    this.attributionControl = this.createAttributionControl();

    // Keep MapLibre's source tracking and sanitization in a detached control.
    const control = this.attributionControl.onAdd(this.map);
    this.attributionContent = control.querySelector(
      ".maplibregl-ctrl-attrib-inner",
    );
    const notify = () => this.emit("attribution-change");
    this.attributionObserver = new MutationObserver(notify);
    this.attributionObserver.observe(this.attributionContent, {
      childList: true,
      subtree: true,
    });
    notify();
  }

  destroy() {
    this.attributionObserver?.disconnect();
    this.attributionControl?.onRemove();
    this.attributionControl = null;
    super.destroy();
  }

  onSceneReady() {
    super.onSceneReady();
    // The pinned VIMOC release supplies camera-following lights.
    for (const child of [...this.scene.children]) {
      if (child.isLight) child.removeFromParent();
    }

    const hemisphere = new HemisphereLight(0xffffff, 0x777777, 1.75);
    hemisphere.position.set(0.6, 1, -0.4);
    this.scene.add(new AmbientLight(0xffffff, 0.9), hemisphere);
  }
}

export function createMapViewer(container, dataset) {
  const showTerrain = terrain.heightMode !== "flat";
  const viewer = new MultiRoofsMapViewer(container, {
    dataset,
    toLngLat: (longitude, latitude, height) => [longitude, latitude, height],
    enablePicking: false,
    showTerrain,
    showHillshade: false,
    fitOnLoad: false,
    config: {
      mapStyleUrl: basemapStyleUrls[defaultBasemapStyle],
      terrainTileJsonUrl: showTerrain ? terrain.tileJsonUrl : undefined,
      terrainEncoding: terrain.encoding,
    },
  });

  viewer.cityLayer.setAttributeColors(defaultModelColors);
  viewer.map.jumpTo({ pitch: 35 });
  viewer.map.getCanvas().setAttribute("aria-label", "MultiRoofs map");

  return viewer;
}
