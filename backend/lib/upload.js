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

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDirectory);
    },
    filename: (req, file, cb) => {
        const extension = allowedImageTypes.get(file.mimetype);
        if (!extension) {
            const error = new Error("Unsupported image type.");
            error.status = 415;
            return cb(error);
        }
        cb(null, `${randomUUID()}${extension}`);
    },
});

export const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
        if (!allowedImageTypes.has(file.mimetype)) {
            const error = new Error("Unsupported image type.");
            error.status = 415;
            return cb(error);
        }
        cb(null, true);
    },
});

async function removeUploadedFile(filePath) {
    try {
        await unlink(filePath);
    } catch (error) {
        if (error?.code !== "ENOENT") throw error;
    }
}

export async function verifyUploadedImage(req, _res, next) {
    if (!req.file) return next();

    try {
        const detectedType = await fileTypeFromFile(req.file.path);
        if (!detectedType || detectedType.mime !== req.file.mimetype) {
            await removeUploadedFile(req.file.path);
            const error = new Error("Unsupported image type.");
            error.status = 415;
            return next(error);
        }
        return next();
    } catch (error) {
        await removeUploadedFile(req.file.path);
        return next(error);
    }
}
