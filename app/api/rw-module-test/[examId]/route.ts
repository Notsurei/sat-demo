"use server";

import { NextRequest, NextResponse } from "next/server";
import { Subject } from "@prisma/client";

import { prisma } from "../../util/prisma";
import { getUserFromRequest } from "@/app/api/util/auth";
import { UnauthorizedError } from "@/app/api/util/permission";

interface RouteContext {
  params: Promise<{ examId: string }>;
}

const NO_STORE = {
  "Cache-Control": "no-store, max-age=0, must-revalidate",
} as const;

const ADMIN_ROLES = new Set(["ADMIN", "SUPER_ADMIN"]);

const RW_SUBJECTS: Subject[] = [Subject.SAT_RW];

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    /* 1. Auth */
    const user = getUserFromRequest(request);

    /* 2. RBAC — chỉ ADMIN */
    if (!ADMIN_ROLES.has(user.role)) {
      return NextResponse.json(
        { success: false, message: "Forbidden" },
        { status: 403, headers: NO_STORE },
      );
    }

    /* 3. Validate examId */
    const { examId } = await context.params;
    if (!examId || !/^c[a-z0-9]{24}$/i.test(examId)) {
      return NextResponse.json(
        { success: false, message: "Invalid exam ID" },
        { status: 400, headers: NO_STORE },
      );
    }

    /* 4. Load exam */
    const exam = await prisma.exam.findUnique({
      where: { id: examId },
      select: {
        id: true,
        title: true,
        description: true,
        version: true,
        duration: true,
        totalQuestions: true,
        sections: {
          where: { subject: { in: RW_SUBJECTS } },
          orderBy: { order: "asc" },
          select: {
            id: true,
            subject: true,
            title: true,
            order: true,
            duration: true,
            moduleNumber: true,
            variant: true,
            questions: {
              orderBy: { order: "asc" },
              select: {
                id: true,
                order: true,
                question: {
                  select: {
                    id: true,
                    externalId: true,
                    prompt: true,
                    passage: true,
                    domain: true,
                    subtopic: true,
                    difficulty: true,
                    type: true,
                    options: {
                      orderBy: { label: "asc" },
                      select: {
                        id: true,
                        label: true,
                        content: true,
                        /* KHÔNG select isCorrect */
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!exam) {
      return NextResponse.json(
        { success: false, message: "Exam not found" },
        { status: 404, headers: NO_STORE },
      );
    }

    if (exam.sections.length === 0) {
      return NextResponse.json(
        { success: false, message: "This exam has no RW sections" },
        { status: 404, headers: NO_STORE },
      );
    }

    /* 5. Audit log */
    console.info("[admin/rw-module.view]", {
      adminId: user.id,
      examId,
      at: new Date().toISOString(),
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: exam.id,
          title: exam.title,
          description: exam.description,
          version: exam.version,
          duration: exam.duration,
          totalQuestions: exam.totalQuestions,
          rwSectionCount: exam.sections.length,
          rwQuestionCount: exam.sections.reduce(
            (sum, s) => sum + s.questions.length,
            0,
          ),
          sections: exam.sections,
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
    console.error("GET /api/rw-module/[examId] error:", error);
    return NextResponse.json(
      { success: false, message: "Failed to fetch RW module" },
      { status: 500, headers: NO_STORE },
    );
  }
}
