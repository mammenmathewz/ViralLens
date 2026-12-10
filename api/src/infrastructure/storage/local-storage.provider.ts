import { constants } from "node:fs";
import { copyFile, lstat, mkdir, open, readdir, realpath, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError } from "../../common/errors/app-error.js";

const project = fileURLToPath(new URL("../../../../", import.meta.url));
const uuid = z.uuid();
const validId = (id: string) => uuid.safeParse(id).success;
export const storageFailure = () => new AppError(503, "DOCUMENT_STORAGE_ERROR", "Document storage unavailable");

export class LocalStorage {
  readonly root = resolve(project, env.STORAGE_LOCAL_PATH);
  readonly temporary = resolve(project, env.STORAGE_TEMP_PATH);

  async initialize() {
    for (const dir of [this.root, this.temporary]) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      if (resolve(await realpath(dir)) !== dir) throw storageFailure();
    }
    if (this.root === this.temporary) throw storageFailure();
  }
  private async path(key: string) {
    const [owner, filename, ...extra] = key.split("/");
    if (extra.length || !validId(owner) || !filename?.endsWith(".pdf") || !validId(filename.slice(0,-4))) throw storageFailure();
    const folder = join(this.root, owner);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    if (resolve(await realpath(folder)) !== folder) throw storageFailure();
    return join(folder, filename);
  }
  async upload(key: string, source: string) {
    if (dirname(source) !== this.temporary) throw storageFailure();
    await copyFile(source, await this.path(key), constants.COPYFILE_EXCL);
  }
  async download(key: string) {
    const path = await this.path(key);
    if (!(await lstat(path)).isFile()) throw storageFailure();
    return (await open(path, "r")).createReadStream();
  }
  async delete(key: string) { await rm(await this.path(key), { force: true }); }
  async *keys() {
    for (const folder of await readdir(this.root, { withFileTypes: true })) {
      if (!folder.isDirectory() || !validId(folder.name)) continue;
      for (const f of await readdir(join(this.root, folder.name), { withFileTypes: true })) {
        if (f.isFile() && f.name.endsWith(".pdf") && validId(f.name.slice(0,-4))) yield folder.name + "/" + f.name;
      }
    }
  }
  async clearTemporary() {
    for (const f of await readdir(this.temporary, { withFileTypes: true })) {
      if (f.isFile() && validId(f.name)) await rm(join(this.temporary, f.name), { force: true });
    }
  }
}
export type StorageProvider = Pick<LocalStorage, "upload" | "download" | "delete" | "keys" | "clearTemporary" | "temporary">;
