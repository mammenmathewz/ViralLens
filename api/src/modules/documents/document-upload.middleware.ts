import multer from "multer";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { Request,Response,RequestHandler } from "express";
import { AppError } from "../../common/errors/app-error.js";
import { env } from "../../config/env.js";



/**
 * Handles PDF uploads using Multer with temporary local disk storage.
 *
 * This implementation is intentionally simplified for the current scope.
 * In a production environment, the upload and document ingestion architecture
 * would be designed around the application's scalability, security, and
 * reliability requirements.
 *
 * A production implementation could use object storage (e.g., Amazon S3)
 * with presigned uploads, malware scanning, and event-driven processing
 * through EventBridge, SQS, or Lambda for asynchronous document extraction
 * and ingestion.
 *
 * Temporary files are cleaned up after request processing, regardless
 * of whether the operation succeeds or fails.
 */


export function uploader(directory:string, handle:(req:Request,res:Response,file:Express.Multer.File)=>Promise<void>): RequestHandler {
  const receive = multer({
    storage:multer.diskStorage({destination:directory, filename:(_req,_file,cb)=>cb(null,randomUUID())}),
    limits:{files:1,fields:2,parts:4,fieldSize:1024,fileSize:env.MAX_UPLOAD_SIZE_MB*1024*1024},
    fileFilter:(_req,file,cb)=>{
      if (file.mimetype !== "application/pdf") return cb(new AppError(415,"INVALID_FILE_TYPE","Expected a PDF file"));
      cb(null,true);
    },
  }).single("file");
  return async (req,res) => {
    try {
      await new Promise<void>((resolve,reject)=>receive(req,res,error=>error ? reject(error) : resolve()));
      if (!req.file) throw new AppError(400,"FILE_REQUIRED","PDF file required");
      await handle(req,res,req.file);
    } catch (error) {
      if (error instanceof multer.MulterError) {
        if (error.code === "LIMIT_FILE_SIZE") throw new AppError(413,"FILE_TOO_LARGE","PDF exceeds upload limit");
        throw new AppError(400,"VALIDATION_ERROR","Invalid multipart fields");
      }
      if (error instanceof Error && /^(Unexpected end of form|Malformed part header|Multipart: Boundary not found)$/.test(error.message))
        throw new AppError(400,"VALIDATION_ERROR","Malformed multipart request");
      throw error;
    } finally { if (req.file?.path) await rm(req.file.path,{force:true}); }
  };
}
