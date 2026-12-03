-- Knowledge lane: uniqueness for sync upserts + pgvector ANN index
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_documents_source_external_uidx
  ON knowledge_documents (source_id, external_key);

-- HNSW works well for M0-scale corpora (upload / URL ingest).
CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_hnsw_idx
  ON knowledge_chunks
  USING hnsw (embedding vector_cosine_ops);
