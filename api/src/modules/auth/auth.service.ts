import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import type { Users } from "./auth.repository.js";
import type { Login, Signup } from "./auth.schema.js";
import { AppError, unauthorized } from "../../common/errors/app-error.js";

const dummyHash = bcrypt.hashSync(randomBytes(32).toString("hex"), 12);
export class AuthService {
  constructor(private readonly users: Users) {}
  async signup({ name, email, password }: Signup) {
    return this.users.create({ name, email, passwordHash: await bcrypt.hash(password, 12) });
  }
  async login({ email, password }: Login) {
    const user = await this.users.findByEmail(email);
    const matches = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
    if (!user || !matches) throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    return { id: user.id, email: user.email, name: user.name, createdAt: user.createdAt };
  }
  async me(id: string) {
    const user = await this.users.findById(id);
    if (!user) throw unauthorized();
    return user;
  }
}
