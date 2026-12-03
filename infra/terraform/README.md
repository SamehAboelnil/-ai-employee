# Terraform (staging/prod) — stub

AWS Sydney (`ap-southeast-2`) target for ECS `api`/`worker`, RDS Postgres+pgvector, S3, IAM Bedrock, Secrets Manager.

**Not required to start coding M0.** Apply before external pilot.

Modules to add later:

- `vpc` / private subnets
- `ecs` services: api, worker
- `rds` Postgres 16 + pgvector
- `s3` transcripts + KB mirrors
- `iam` task role: Bedrock invoke, S3, Secrets
- `alb` HTTPS → api
