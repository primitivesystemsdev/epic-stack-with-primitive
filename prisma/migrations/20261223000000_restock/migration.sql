CREATE TABLE "RestockReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "demo" BOOLEAN NOT NULL,
    "target" TEXT NOT NULL,
    "stock" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "runId" TEXT,
    "terminal" TEXT,
    "stockouts" INTEGER,
    CONSTRAINT "RestockReport_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "RestockReport_runId_key" ON "RestockReport"("runId");
CREATE UNIQUE INDEX "RestockReport_ownerId_demo_key" ON "RestockReport"("ownerId", "demo");
