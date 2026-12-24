import multer from "multer";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "url";
import { fileTypeFromFile } from "file-type";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDirectory = path.join(__dirname, "..", "public", "uploads");
fs.mkdirSync(uploadDirectory, { recursive: true });

const allowedImageTypes = new Map([
    ["image/jpeg", ".jpg"],
    ["image/png", ".png"],
    ["image/webp", ".webp"],
    ["image/gif", ".gif"],
]);
const allowedMediaTypes = new Map([
    ...allowedImageTypes,
    ["video/mp4", ".mp4"],
    ["video/webm", ".webm"],
    ["audio/mpeg", ".mp3"],
    ["audio/wav", ".wav"],
    ["audio/ogg", ".ogg"],
]);
const detectedMimeAliases = new Map([["audio/wav", new Set(["audio/wav", "audio/vnd.wave"])] ]);

function createUpload(allowedTypes, kind) {
    return multer({
        storage: multer.diskStorage({
            destination: (_req, _file, cb) => cb(null, uploadDirectory),
            filename: (_req, file, cb) => {
                const extension = allowedTypes.get(file.mimetype);
                if (!extension) {
                    const error = new Error(`Unsupported ${kind} type.`);
                    error.status = 415;
                    return cb(error);
                }
                cb(null, `${randomUUID()}${extension}`);
            },
        }),
        limits: { fileSize: 10 * 1024 * 1024, files: 1 },
        fileFilter: (_req, file, cb) => {
            if (!allowedTypes.has(file.mimetype)) {
                const error = new Error(`Unsupported ${kind} type.`);
                error.status = 415;
                return cb(error);
            }
            cb(null, true);
        },
    });
}

export const upload = createUpload(allowedImageTypes, "image");
export const mediaUpload = createUpload(allowedMediaTypes, "media");

async function verifyUploadedFile(req, next, allowedTypes, kind) {
    if (!req.file) return next();

    try {
        const detectedType = await fileTypeFromFile(req.file.path);
        const acceptedDetectedTypes = detectedMimeAliases.get(req.file.mimetype) ?? new Set([req.file.mimetype]);
        if (!allowedTypes.has(req.file.mimetype) || !detectedType || !acceptedDetectedTypes.has(detectedType.mime)) {
            await removeUploadedFile(req.file.path);
            const error = new Error(`Unsupported ${kind} type.`);
            error.status = 415;
            return next(error);
        }
        return next();
    } catch (error) {
        await removeUploadedFile(req.file.path);
        return next(error);
    }
}

export async function verifyUploadedImage(req, _res, next) {
    return verifyUploadedFile(req, next, allowedImageTypes, "image");
}

export async function verifyUploadedMedia(req, _res, next) {
    return verifyUploadedFile(req, next, allowedMediaTypes, "media");
}

async function removeUploadedFile(filePath) {
    try {
        await unlink(filePath);
    } catch (error) {
        if (error?.code !== "ENOENT") throw error;
    }
}
