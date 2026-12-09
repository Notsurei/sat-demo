/*
  Warnings:

  - You are about to drop the column `tokenId` on the `UserSession` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "UserSession_tokenId_key";

-- AlterTable
ALTER TABLE "UserSession" DROP COLUMN "tokenId";
