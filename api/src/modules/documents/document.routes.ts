import { Router,type Request } from "express";
import { pipeline } from "node:stream/promises";
import { authenticate } from "../../common/middleware/authenticate.js";
import { unauthorized } from "../../common/errors/app-error.js";
import { validate } from "../../common/middleware/validate.js";
import { uploader } from "./document-upload.middleware.js";
import { fields, listing, target } from "./document.schema.js";
import type { DocumentService } from "./document.service.js";

function owner(req:Request) {
  if (!req.user) throw unauthorized();
  return req.user.id;
}
export function documentRoutes(service:DocumentService) {
  const routes = Router();
  routes.use(authenticate, (_req,res,next)=>{ res.set("Cache-Control","private, no-store"); next(); });
  const upload = (replace:boolean) => uploader(service.storage.temporary, async (req,res,file)=>{
    const id = replace ? target.parse(req).params.id : undefined;
    const document = await service.upload(owner(req),file,fields.parse(req.body),id);
    res.status(replace ? 200 : 201).json({success:true,data:{document}});
  });
  routes.post("/:id/retry",validate(target,async ({params},req,res)=>{
    res.json({success:true,data:{document:await service.retry(owner(req),params.id)}});
  }));
  routes.post("/",upload(false));
  routes.put("/:id/replace",upload(true));
  routes.get("/",validate(listing,async ({query},req,res)=>{
    res.json({success:true,data:await service.list(owner(req),query)});
  }));
  routes.get("/:id",validate(target,async ({params},req,res)=>{
    res.json({success:true,data:{document:await service.details(owner(req),params.id)}});
  }));
  routes.get("/:id/file",validate(target,async ({params},req,res)=>{
    const {stream,name} = await service.file(owner(req),params.id);
    res.attachment(name).type("application/pdf");
    await pipeline(stream,res);
  }));
  routes.delete("/:id",validate(target,async ({params},req,res)=>{
    await service.remove(owner(req),params.id);
    res.sendStatus(204);
  }));
  return routes;
}
