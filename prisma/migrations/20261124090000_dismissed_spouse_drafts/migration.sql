-- Spouse drafts a user removed from their tree ("-" on a draft card).
CREATE TABLE "DismissedSpouseDraft" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "relationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DismissedSpouseDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DismissedSpouseDraft_userId_relationId_key" ON "DismissedSpouseDraft"("userId", "relationId");
CREATE INDEX "DismissedSpouseDraft_userId_idx" ON "DismissedSpouseDraft"("userId");

ALTER TABLE "DismissedSpouseDraft" ADD CONSTRAINT "DismissedSpouseDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DismissedSpouseDraft" ADD CONSTRAINT "DismissedSpouseDraft_relationId_fkey" FOREIGN KEY ("relationId") REFERENCES "Relation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
