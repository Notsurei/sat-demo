"use server";

import { NextResponse, NextRequest } from "next/server";
import { prisma } from "@/app/api/util/prisma";
import { getUserFromRequest } from "../../util/auth";

export async function DELETE(request: NextRequest) {
  try {
    const user = getUserFromRequest(request);
    const userId = user.id;

    if (!userId) {
      return NextResponse.json(
        {
          success: false,
          error: "Unauthorized",
        },
        {
          status: 401,
        },
      );
    }

    const result = await prisma.smartMemory.deleteMany({
      where: {
        userId,
      },
    });

    return NextResponse.json({
      success: true,

      deletedCount: result.count,

      message: "Smart Memory has been reset successfully",
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Internal Server Error",
      },
      {
        status: 500,
      },
    );
  }
}
