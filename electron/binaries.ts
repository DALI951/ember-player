import path from 'path';
import fs from 'fs';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const ffmpegStaticPath: string = require('ffmpeg-static');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ffprobeStaticObj: { path: string } = require('ffprobe-static');

function fixAsarPath(binPath: string): string {
  if (!binPath) return binPath;
  const unpacked = binPath.replace('app.asar', 'app.asar.unpacked');
  if (fs.existsSync(unpacked)) {
    return unpacked;
  }
  return binPath;
}

export function getFfmpegPath(): string {
  return fixAsarPath(ffmpegStaticPath);
}

export function getFfprobePath(): string {
  return fixAsarPath(ffprobeStaticObj.path);
}

export function getThumbnailsDir(userDataPath: string): string {
  const dir = path.join(userDataPath, 'thumbnails');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}
