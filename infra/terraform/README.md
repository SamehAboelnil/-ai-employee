# Terraform — AU staging (`ap-southeast-2`)

Foundation staging scaffold for **SamehAboelnil/-ai-employee**. No Property/PMS.

| Piece | What this creates |
| --- | --- |
| Network | VPC, public + private subnets, IGW, optional NAT |
| Security groups | ALB, ECS `api` / `worker` / `portal`, RDS |
| RDS | Postgres 16 (encrypted); enable **pgvector** after apply |
| S3 | Data bucket (transcripts / KB mirrors), SSE, public access blocked |
| Secrets Manager | `ai-employee/shared/DATABASE_URL` + `ai-employee/shared/app` placeholders |
| IAM | ECS execution + task roles (S3, Secrets, Bedrock invoke) |
| ECS/Fargate | Cluster + services: `api`, `worker`, `portal` behind an ALB |
| ECR | Repos `ai-employee-api`, `ai-employee-worker`, `ai-employee-portal` (task image defaults) |

**Locked versions:** Terraform `1.10.5`, AWS provider `5.84.0` (see `versions.tf` / `.terraform-version`).

Local app work still uses **Docker Compose** (`infra/compose`). Apply this stack before an external AU pilot — not required to code M0 locally.

**Full runbook:** [docs/staging-deploy.md](../../docs/staging-deploy.md) (IAM, secret names, Bedrock IDs, image build/push, smoke, destroy).  
**Vars example:** `staging.tfvars.example` (copy to gitignored `staging.tfvars`).  
**Dockerfiles:** `apps/{api,worker,portal}/Dockerfile` (build from repo root).

> **Do not apply without AWS credentials** for the target account. CI only runs fmt/validate (+ Dockerfile smoke).

## Prerequisites (plan / apply only)

1. AWS account with rights in `ap-southeast-2`
2. Terraform **1.10.5** ([releases](https://releases.hashicorp.com/terraform/1.10.5/) or `tfenv`)
3. AWS credentials configured (`AWS_PROFILE` / env keys) — **not needed for CI fmt/validate**

```bash
terraform version   # must report v1.10.5
aws sts get-caller-identity
```

## Plan / apply

```bash
cd infra/terraform

# Preferred: staging-specific example (also terraform.tfvars.example exists)
cp staging.tfvars.example staging.tfvars

# Init (local state by default)
terraform init

# Review — stop if aws sts get-caller-identity fails
terraform plan -var-file=staging.tfvars -out=tfplan

# Apply when ready (creates billable resources: NAT, RDS, ALB, Fargate…)
terraform apply tfplan
```

Optional remote state: uncomment the `backend "s3"` block in `versions.tf`, then:

```bash
cp backend.hcl.example backend.hcl   # edit bucket / DynamoDB table
terraform init -backend-config=backend.hcl
```

### After apply

1. **pgvector:** connect to RDS and run `CREATE EXTENSION IF NOT EXISTS vector;`
2. **Secrets:** replace `REPLACE_ME` values in `ai-employee/shared/app` (channel / auth / KB OAuth)
3. **Images:** build + push to the ECR repos this stack creates (see runbook); defaults are `${ecr}/ai-employee-{api,worker,portal}:latest`
4. **HTTPS (optional):** leave `acm_certificate_arn = ""` for HTTP-only `:80`. Set a Sydney ACM ARN to attach HTTPS `:443` (see runbook “Optional ACM HTTPS”); HTTP stays up for smoke
5. Set `PUBLIC_WEBHOOK_BASE_URL` to the HTTPS origin once ACM + DNS are ready (Twilio needs HTTPS)

## CI (no AWS credentials)

GitHub Actions job `terraform` runs:

```bash
terraform fmt -check -recursive
terraform init -backend=false
terraform validate
```

Job `docker` checks Dockerfiles exist, runs `scripts/hadolint-lite.sh`, and smoke-builds the api image — **no ECR push**.

Those paths must stay green **without** live AWS. Do **not** add `terraform plan` / `apply` or registry push to default CI.

## Layout

```
infra/terraform/
  versions.tf / providers.tf / variables.tf / locals.tf / main.tf / outputs.tf
  modules/
    network/          VPC + subnets
    security_groups/  ALB, ECS, RDS
    rds/              Postgres 16
    s3/               data bucket
    secrets/          SM placeholders
    ecr/              ai-employee-{api,worker,portal}
    iam/              task + execution roles
    ecs/              cluster, services, ALB
```

## Destroy

```bash
terraform destroy
```

Staging sets RDS `deletion_protection = false` and Secrets Manager `recovery_window_in_days = 0` so tear-down is practical. Tighten both before any paid pilot.
