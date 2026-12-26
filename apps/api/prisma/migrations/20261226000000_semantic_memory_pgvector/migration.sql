-- Enable pgvector extension (ADR-0026)
CREATE EXTENSION IF NOT EXISTS "vector";

-- AlterEnum
ALTER TYPE "memory_category" ADD VALUE 'decision';

-- CreateEnum
CREATE TYPE "memory_kind" AS ENUM ('fact', 'preference', 'decision', 'hypothesis');

-- CreateEnum
CREATE TYPE "memory_status" AS ENUM ('active', 'outdated');

-- CreateEnum
CREATE TYPE "knowledge_source_type" AS ENUM ('note', 'project_doc', 'conversation_summary');

-- AlterTable
ALTER TABLE "user_memories"
    ADD COLUMN "kind" "memory_kind" NOT NULL DEFAULT 'fact',
    ADD COLUMN "status" "memory_status" NOT NULL DEFAULT 'active',
    ADD COLUMN "project" VARCHAR(64),
    ADD COLUMN "source_detail" VARCHAR(200),
    ADD COLUMN "superseded_by_id" UUID,
    ADD COLUMN "embedding_model" VARCHAR(128),
    ADD COLUMN "embedding" vector;

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source_type" "knowledge_source_type" NOT NULL DEFAULT 'note',
    "source_key" VARCHAR(200) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "project" VARCHAR(64),
    "chunk_index" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "embedding_model" VARCHAR(128),
    "embedding" vector,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_memories_user_id_status_updated_at_idx" ON "user_memories"("user_id", "status", "updated_at");

-- CreateIndex
CREATE INDEX "user_memories_user_id_project_idx" ON "user_memories"("user_id", "project");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_user_id_source_type_source_key_chunk_index_key" ON "knowledge_chunks"("user_id", "source_type", "source_key", "chunk_index");

-- CreateIndex
CREATE INDEX "knowledge_chunks_user_id_project_idx" ON "knowledge_chunks"("user_id", "project");

-- CreateIndex
CREATE INDEX "knowledge_chunks_user_id_source_type_updated_at_idx" ON "knowledge_chunks"("user_id", "source_type", "updated_at");

-- AddForeignKey
ALTER TABLE "user_memories" ADD CONSTRAINT "user_memories_superseded_by_id_fkey" FOREIGN KEY ("superseded_by_id") REFERENCES "user_memories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
