// What the Service Atlas scene (site/atlas/scene.js) uses of three.js. Only
// these are bundled into site/vendor/three-<version>/three.js
// (tests/site/make-three.mjs).
export {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry,
  DirectionalLight, DoubleSide, Float32BufferAttribute, FogExp2, Group, HemisphereLight, InstancedMesh, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, NoColorSpace, Object3D, PerspectiveCamera, PlaneGeometry, Scene,
  ShaderMaterial, TextureLoader, Vector3, Vector4, WebGLRenderer,
} from "three";
export {RoundedBoxGeometry} from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
export {mergeGeometries} from "three/examples/jsm/utils/BufferGeometryUtils.js";
