"use server";

import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export async function GET(request: NextRequest) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    const url = new URL(request.url);
    const limitRaw = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
    const offsetRaw = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.trunc(limitRaw), 1), MAX_LIMIT)
      : DEFAULT_LIMIT;
    const offset = Number.isFinite(offsetRaw)
      ? Math.max(Math.trunc(offsetRaw), 0)
      : 0;

    const where = { userId };

    const [history, total] = await Promise.all([
      prisma.practice.findMany({
        where,
        orderBy: { startedAt: "desc" },
        skip: offset,
        take: limit,
        select: {
          id: true,
          subject: true,
          domain: true,
          subtopic: true,
          mode: true,
          status: true,
          totalQuestions: true,
          answeredQuestions: true,
          correctAnswers: true,
          score: true,
          timeSpent: true,
          difficulty: true,
          startedAt: true,
          completedAt: true,
        },
      }),
      prisma.practice.count({ where }),
    ]);

    return NextResponse.json(
      {
        success: true,
        data: history,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + history.length < total,
        },
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401, headers: NO_STORE },
      );
    }
    console.error("Error fetching practice history:", error);
    return NextResponse.json(
      { success: false, error: "Failed to load practice history" },
      { status: 500, headers: NO_STORE },
    );
  }
}