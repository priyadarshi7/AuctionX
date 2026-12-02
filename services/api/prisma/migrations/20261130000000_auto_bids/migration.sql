-- CreateEnum
CREATE TYPE "AutoBidStatus" AS ENUM ('ACTIVE', 'STOPPED', 'LIMIT_REACHED', 'ENDED', 'FAILED');

-- CreateTable
CREATE TABLE "auto_bids" (
    "id" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "stepCents" INTEGER NOT NULL,
    "maxCents" INTEGER NOT NULL,
    "status" "AutoBidStatus" NOT NULL DEFAULT 'ACTIVE',
    "bidsPlaced" INTEGER NOT NULL DEFAULT 0,
    "lastBidAmountCents" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "auto_bids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auto_bids_status_idx" ON "auto_bids"("status");

-- CreateIndex
CREATE UNIQUE INDEX "auto_bids_auctionId_bidderId_key" ON "auto_bids"("auctionId", "bidderId");

-- AddForeignKey
ALTER TABLE "auto_bids" ADD CONSTRAINT "auto_bids_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auto_bids" ADD CONSTRAINT "auto_bids_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
