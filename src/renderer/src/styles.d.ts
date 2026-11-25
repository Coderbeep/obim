declare module "*.css";

declare module "*.css?raw" {
  const css: string;
  export default css;
}

declare module "*?url" {
  const url: string;
  export default url;
}
