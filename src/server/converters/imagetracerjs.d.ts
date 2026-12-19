declare module 'imagetracerjs' {
  interface ImageDataLike {
    width: number;
    height: number;
    data: Uint8ClampedArray | Uint8Array;
  }
  const ImageTracer: {
    imagedataToSVG(imgd: ImageDataLike, options?: Record<string, unknown>): string;
  };
  export default ImageTracer;
}
