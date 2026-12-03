# AU staging deploy (Terraform)

Runbook for the Foundation staging stack in **`ap-southeast-2`** (`infra/terraform`).  
Local M0 work still uses Docker Compose — see [local-dev.md](./local-dev.md).

> **Do not `terraform apply` without AWS credentials** for the target account.  
> This repo ships scaffolds + this runbook only. Live apply is out of band until Sameh supplies account access (see working assumptions). CI never plans or applies.

## What gets created

| Piece | Notes |
| --- | --- |
| VPC + subnets + optional NAT | Private ECS tasks egress via NAT when enabled |
| Security groups | ALB, ECS `api` / `worker` / `portal`, RDS |
| RDS Postgres 16 | Encrypted; **pgvector** enabled manually after apply |
| S3 data bucket | Transcripts / KB mirrors; SSE; public access blocked |
| Secrets Manager | Placeholder secrets (names below) |
| IAM | ECS execution + task roles (S3, Secrets, Bedrock invoke) |
| ECS/Fargate + ALB | Services `api`, `worker`, `portal` |

Pinned tooling: Terraform **1.10.5**, AWS provider **5.84.0**.

## Required AWS IAM (operator who runs apply)

The human/CI principal that runs `terraform plan|apply|destroy` needs rights in `ap-southeast-2` to create and manage at least:

- **EC2 / VPC** — VPC, subnets, route tables, IGW, NAT, EIPs, security groups
- **RDS** — subnet groups, instances, parameter groups
- **S3** — bucket + encryption / public-access-block
- **Secrets Manager** — create/update/delete secrets + versions
- **IAM** — create/attach roles and inline policies for ECS execution + task (pass-role to `ecs-tasks.amazonaws.com`)
- **ECS / ECR pull** — cluster, task definitions, services; pull from ECR (or public ECR placeholders)
- **ELB** — ALB, target groups, listeners/rules
- **CloudWatch Logs** — log groups for ECS
- **Bedrock (account setup)** — model access enabled for the chat + embed IDs below (task role invokes; operator usually enables model access in console once)
- **Optional ACM** — request/validate certs if using HTTPS
- **Optional remote state** — S3 + DynamoDB for the backend in `backend.hcl.example`

Least-privilege custom policies can be tightened later; for first staging bootstrap, AdministratorAccess (or an equivalent platform-engineer role scoped to this account) is the practical path.

ECS **task** role (created by Terraform) can:

- `s3:GetObject|PutObject|DeleteObject|ListBucket` on the data bucket
- `secretsmanager:GetSecretValue|DescribeSecret` on shared secrets + `ai-employee/office/*`
- `bedrock:InvokeModel` (+ stream) on the pinned foundation-model ARNs
- CloudWatch log write

ECS **execution** role uses the managed `AmazonECSTaskExecutionRolePolicy` plus `GetSecretValue` for injected secrets.

## Secrets Manager names

Created by the `secrets` module (prefix `ai-employee/shared`):

| Secret name | Purpose |
| --- | --- |
| `ai-employee/shared/DATABASE_URL` | Postgres URL for api + worker (seeded from RDS output) |
| `ai-employee/shared/app` | JSON bag of channel / auth / KB placeholders |

JSON keys inside `ai-employee/shared/app` (all start as `REPLACE_ME`):

`WEBHOOK_SECRET`, `TWILIO_AUTH_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_SMS_FROM`, `TWILIO_WHATSAPP_FROM`, `TWILIO_WEBHOOK_SECRET`, `POSTMARK_SERVER_TOKEN`, `POSTMARK_WEBHOOK_SECRET`, `PUBLIC_WEBHOOK_BASE_URL`, `ANTHROPIC_API_KEY`, `CLERK_SECRET_KEY`, `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_EMAIL`, `CONFLUENCE_API_TOKEN`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`

Office-scoped secrets (not created by this stack; task role can read when present):

- `ai-employee/office/<officeId>/confluence`
- `ai-employee/office/<officeId>/google_drive`

Canonical env names: `packages/foundation-trust` → `SECRET_ENV_NAMES` / `SECRETS_MANAGER_PREFIXES`.

**Never commit secret values.** Put real values into Secrets Manager after apply (console/CLI), not into `*.tfvars`.

## Bedrock model IDs (Sydney)

Defaults (also in `staging.tfvars.example` / Terraform variables):

| Use | Variable | Model ID |
| --- | --- | --- |
| Chat (Claude) | `bedrock_chat_model_id` | `anthropic.claude-3-5-sonnet-20241022-v2:0` |
| Embeddings | `bedrock_embed_model_id` | `amazon.titan-embed-text-v2:0` |

Region: **`ap-southeast-2`**. Enable model access in the Bedrock console for that account/region before expecting live inference. Local/CI keep `LLM_MODE=mock` when credentials are absent.

## Prerequisites

1. AWS account + credentials (`AWS_PROFILE` or env keys) with the IAM above  
2. Terraform **1.10.5**  
3. Optional: ECR images for api / worker / portal (defaults are public Node placeholders — services will not serve the real app until images are swapped)

```bash
terraform version   # v1.10.5
aws sts get-caller-identity
```

If `get-caller-identity` fails, **stop** — do not apply.

## Apply

```bash
cd infra/terraform

cp staging.tfvars.example staging.tfvars
# Edit staging.tfvars: ECR URIs, optional acm_certificate_arn, sizing.

# Local state (default). For remote state: uncomment backend in versions.tf,
# copy backend.hcl.example → backend.hcl, then:
#   terraform init -backend-config=backend.hcl
terraform init

terraform plan -var-file=staging.tfvars -out=tfplan
# Review carefully — NAT, RDS, ALB, Fargate are billable.

terraform apply tfplan
```

Equivalent using a gitignored `terraform.tfvars` copy of the example also works (`cp staging.tfvars.example terraform.tfvars`). Prefer `-var-file=staging.tfvars` so the staging intent is explicit.

## After apply

1. **pgvector** — connect to RDS and run:
   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   ```
2. **Secrets** — replace `REPLACE_ME` fields in `ai-employee/shared/app`; set `PUBLIC_WEBHOOK_BASE_URL` to the ALB (or custom DNS) base URL.
3. **Images** — publish to ECR, set `container_image_*` in `staging.tfvars`, re-apply.
4. **HTTPS** — set `acm_certificate_arn` (Sydney ACM) and re-apply; until then ALB is HTTP `:80` only.
5. **Bedrock** — confirm model access for the two IDs above in `ap-southeast-2`.
6. **Migrations** — once real api/worker images run against RDS, run the app migrate path (`pnpm migrate` / image entrypoint) against `DATABASE_URL`.

Useful outputs:

```bash
terraform output alb_dns_name
terraform output secrets_database_url_name
terraform output secrets_app_shared_name
terraform output ecs_service_names
terraform output pgvector_note
```

## Post-apply smoke

Only after real images + secrets + (optional) Bedrock access. Placeholder Node images will not pass app smoke.

```bash
ALB="$(terraform output -raw alb_dns_name)"
BASE="http://${ALB}"   # or https://… once ACM is attached

# ALB → api target group routes /healthz and /v1/*
curl -sf "${BASE}/healthz" | jq .

# With real api image + Postgres: expect persistence=postgres
# curl -sf "${BASE}/healthz" | jq '.ok, .persistence'

# Portal default listener (HTTP)
curl -sI "${BASE}/" | head -n 5

# Optional: point local smoke at staging API (requires reachable URL + seeded office)
# API_BASE_URL="${BASE}" pnpm smoke
```

Also check ECS service stability:

```bash
aws ecs describe-services \
  --region ap-southeast-2 \
  --cluster "$(terraform output -raw ecs_cluster_name)" \
  --services $(terraform output -json ecs_service_names | jq -r '.[]') \
  --query 'services[].{name:serviceName,running:runningCount,desired:desiredCount}'
```

## Destroy

```bash
cd infra/terraform
terraform destroy -var-file=staging.tfvars
```

Staging intentionally sets RDS `deletion_protection = false` and Secrets Manager `recovery_window_in_days = 0` so tear-down is practical. Tighten both before any paid pilot. Destroy still needs the same AWS credentials as apply.

## CI vs live apply

| Path | What runs |
| --- | --- |
| GitHub Actions `terraform` job | `fmt -check`, `init -backend=false`, `validate` — **no AWS** |
| This runbook | `plan` / `apply` / `destroy` — **requires AWS** |

Do not add `terraform plan` or `apply` to default CI.

## Related

- `infra/terraform/README.md` — module layout + short plan notes  
- `infra/terraform/staging.tfvars.example` — safe placeholders  
- `docs/trust-plane.md` — residency + secret naming  
- `docs/local-dev.md` — Compose path (no Terraform)
