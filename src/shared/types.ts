export type Format =
  | 'png' | 'jpg' | 'webp' | 'gif' | 'bmp' | 'tiff' | 'avif' | 'ico' | 'svg'
  | 'pdf' | 'docx' | 'epub' | 'txt' | 'html';

export type JobStatus = 'pending' | 'converting' | 'done' | 'error';

export interface ConvertOptions {
  quality?: number; // 1..100
  width?: number; // 1..16384
  height?: number; // 1..16384
  svgThreshold?: number; // 0..255
  svgDetail?: number; // 1..100
  pageSize?: 'A4' | 'Letter';
  fontSize?: number; // 6..72
  title?: string; // max 200 chars
  author?: string; // max 200 chars
}
