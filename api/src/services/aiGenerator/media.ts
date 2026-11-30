import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { getUploadRootPath, storedFileName } from '../../middleware/upload.js';
import { checkImage, generateImage } from './openai.js';
import type { PictureRequest } from './picturePrompts.js';
import type { MediaSource } from './constants.js';

/**
 * Pictures and videos for generated content, stored in our own uploads folder (the app never
 * depends on another service's links). Which source is used is the batch's choice:
 * ai_generated (OpenAI pictures made to match the real meal or exercise) or admin_upload (nothing; an
 * admin adds them). Stock photos were dropped: their matches rarely showed the actual dish or move.
 */

export type MediaResult = { url: string | null; costUsd: number; note?: string };

/** Writes bytes into uploads/<category>/ and returns the path the app loads (/uploads/...). */
export const saveUpload = async (data: Buffer, mimeType: 'image/png' | 'image/jpeg' | 'video/mp4'): Promise<string> => {
  const category = mimeType.startsWith('video/') ? 'video' : 'image';
  const filename = storedFileName(mimeType);
  const directory = path.join(getUploadRootPath(), category);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, filename), data);
  return `${publicOrigin()}/uploads/${category}/${filename}`;
};

/**
 * Uploads are stored as full links (like the admin upload route does), because several app
 * screens use the link as is. PUBLIC_BASE_URL wins; otherwise FRONTEND_URL's origin.
 */
const publicOrigin = () => {
  const raw = process.env.PUBLIC_BASE_URL || process.env.FRONTEND_URL || '';
  try {
    return raw ? new URL(raw).origin : '';
  } catch {
    return '';
  }
};

/**
 * Re-encodes a picture as a JPEG at most 1280 px wide: an AI picture arrives as a ~1.4 MB PNG,
 * and this makes it roughly a tenth of that with no visible loss on a phone. If the bytes can't
 * be read as an image, they are kept as they came.
 */
export const compactPicture = async (data: Buffer, fallback: 'image/png' | 'image/jpeg'): Promise<{ data: Buffer; mimeType: 'image/png' | 'image/jpeg' }> => {
  try {
    const jpeg = await sharp(data).rotate().resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    return { data: jpeg, mimeType: 'image/jpeg' };
  } catch {
    return { data, mimeType: fallback };
  }
};

const savePicture = async (data: Buffer, fallback: 'image/png' | 'image/jpeg') => {
  const picture = await compactPicture(data, fallback);
  return saveUpload(picture.data, picture.mimeType);
};

/** Whether each picture is checked against what it should show (AI_IMAGE_CHECK=off turns it off). */
const checkPictures = () => !/^(off|false|0|no)$/i.test(process.env.AI_IMAGE_CHECK ?? '');

/**
 * One generated picture for a meal, exercise or plan cover (none when the admin uploads them).
 * A review model compares it with what it should show; a clear mismatch (a missing food, extra
 * chicken, a wrong pose, broken anatomy) is made once more with the problem named. The second
 * picture is kept either way, so a plan is never left without one.
 */
export const pictureFor = async (source: MediaSource, request: PictureRequest | string, signal: AbortSignal): Promise<MediaResult> => {
  if (source === 'admin_upload') return { url: null, costUsd: 0 };
  const { prompt, expected, size } = typeof request === 'string' ? { prompt: request, expected: '', size: '1024x1024' as const } : request;
  let image = await generateImage(prompt, signal, size);
  let costUsd = image.costUsd;
  let picture = await compactPicture(image.data, 'image/png');
  let note: string | undefined;
  if (expected && checkPictures()) {
    try {
      const check = await checkImage(expected, picture, signal);
      costUsd += check.costUsd;
      if (!check.matches) {
        image = await generateImage(`${prompt}\n\nThe last attempt was wrong: ${check.problem} Fix exactly that.`, signal, size);
        costUsd += image.costUsd;
        picture = await compactPicture(image.data, 'image/png');
        note = `made again: ${check.problem}`;
      }
    } catch {
      // A failed check keeps the first picture.
    }
  }
  return { url: await saveUpload(picture.data, picture.mimeType), costUsd, ...(note ? { note } : {}) };
};
