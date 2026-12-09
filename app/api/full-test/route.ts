"use server";

import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { prisma } from "../util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const ADMIN_ROLES = new Set(["ADMIN"]);

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export async function GET(request: NextRequest) {
  try {
    const user = getUserFromRequest(request);

    if (!ADMIN_ROLES.has(user.role)) {
      return NextResponse.json(
        { success: false, message: "Forbidden" },
        { status: 403, headers: NO_STORE },
      );
    }

    const url = new URL(request.url);
    const limitRaw = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
    const offsetRaw = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.trunc(limitRaw), 1), MAX_LIMIT)
      : DEFAULT_LIMIT;
    const offset = Number.isFinite(offsetRaw)
      ? Math.max(Math.trunc(offsetRaw), 0)
      : 0;

    const search = (url.searchParams.get("search") ?? "").trim();
    const version = url.searchParams.get("version")?.trim() ?? "";

    const where: Prisma.ExamWhereInput = {};
    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
    }
    if (version) {
      where.version = version;
    }

    const [exams, total] = await Promise.all([
      prisma.exam.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: offset,
        take: limit,
        select: {
          id: true,
          title: true,
          description: true,
          version: true,
          duration: true,
          totalQuestions: true,
          createdAt: true,
          sections: {
            orderBy: { order: "asc" },
            select: {
              id: true,
              subject: true,
              title: true,
              order: true,
              duration: true,
              breakAfter: true,
              _count: { select: { questions: true } },
            },
          },
        },
      }),
      prisma.exam.count({ where }),
    ]);

    console.info("[admin/exam.list]", {
      adminId: user.id,
      filters: { search, version },
      pagination: { limit, offset },
      resultCount: exams.length,
      at: new Date().toISOString(),
    });

    return NextResponse.json(
      {
        success: true,
        data: exams,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + exams.length < total,
        },
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, message: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("GET /api/full-test error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to fetch full tests" },
      { status: 500, headers: NO_STORE },
    );
  }
}
