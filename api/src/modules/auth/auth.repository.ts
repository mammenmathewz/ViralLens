import { Prisma, prisma } from "@virallens/database";
import { AppError } from "../../common/errors/app-error.js";
const publicFields = { id: true, name: true, email: true, createdAt: true } as const;

export class AuthRepository {
  async findByEmail(email: string) {
    return prisma.user.findUnique({ where: { email }, select: { ...publicFields, passwordHash: true } });
  }
  async findById(id: string) {
    return prisma.user.findUnique({ where: { id }, select: publicFields });
  }
  async create(data: { name: string; email: string; passwordHash: string }) {
    try {
      return await prisma.user.create({ data, select: publicFields });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new AppError(409, "CONFLICT", "Email already registered");
      throw error;
    }
  }
}
export type Users = Pick<AuthRepository, "create" | "findById" | "findByEmail">;
