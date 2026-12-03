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
| ECR | Repos `ai-employee-api`, `ai-employee-worker`, `ai-employee-portal` |

Pinned tooling: Terraform **1.10.5**, AWS provider **5.84.0**.

## Required AWS IAM (operator who runs apply)

The human/CI principal that runs `terraform plan|apply|destroy` needs rights in `ap-southeast-2` to create and manage at least:

- **EC2 / VPC** — VPC, subnets, route tables, IGW, NAT, EIPs, security groups
- **RDS** — subnet groups, instances, parameter groups
- **S3** — bucket + encryption / public-access-block
- **Secrets Manager** — create/update/delete secrets + versions
- **IAM** — create/attach roles and inline policies for ECS execution + task (pass-role to `ecs-tasks.amazonaws.com`)
- **ECS / ECR** — cluster, task definitions, services; create/push/pull private ECR repos (`ai-employee-*`)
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
3. Docker (local image builds) — see build/push below  
4. Images pushed to the stack’s ECR repos before expecting healthy ECS services (apply creates empty repos; first successful task pull needs a push)

```bash
terraform version   # v1.10.5
aws sts get-caller-identity
docker version
```

If `get-caller-identity` fails, **stop** — do not apply.

## Container images (local build + ECR push)

Dockerfiles live under each app; **build context is the repo root** (pnpm workspace):

| App | Dockerfile | ECR repository |
| --- | --- | --- |
| API | `apps/api/Dockerfile` | `ai-employee-api` |
| Worker | `apps/worker/Dockerfile` | `ai-employee-worker` |
| Portal | `apps/portal/Dockerfile` | `ai-employee-portal` |

Local build (no AWS required):

```bash
# from repo root
docker build -f apps/api/Dockerfile -t ai-employee-api:local .
docker build -f apps/worker/Dockerfile -t ai-employee-worker:local .
docker build -f apps/portal/Dockerfile -t ai-employee-portal:local .
```

Push to staging ECR (needs AWS creds; repos exist after `terraform apply`):

```bash
REGION=ap-southeast-2
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${REGION}.amazonaws.com"

aws ecr get-login-password --region "$REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"

for svc in api worker portal; do
  docker tag "ai-employee-${svc}:local" "${REGISTRY}/ai-employee-${svc}:latest"
  docker push "${REGISTRY}/ai-employee-${svc}:latest"
done
```

Terraform defaults task images to `${ecr_repo}:latest` (override with `container_image_*` or `container_image_tag` in `staging.tfvars`). Manual push stays credential-gated; optional GitHub Actions publish (below) only runs when repo secrets are set.

## Optional GitHub Actions → ECR publish

Workflow: [`.github/workflows/ecr-publish.yml`](../.github/workflows/ecr-publish.yml).

| Behaviour | Detail |
| --- | --- |
| Secrets **absent** | Gate job prints a skip message and exits **success** (no-op). Default CI stays green without AWS. |
| Secrets **present** | Builds `api` / `worker` / `portal` from repo-root Dockerfiles and pushes to ECR in `ap-southeast-2` as `:latest` and `:<12-char-sha>`. |
| Triggers | `push`/`pull_request` to `main`, plus `workflow_dispatch`. |
| Never | `terraform plan` / `apply`, and never commits secret values. |

### Required GitHub Actions secrets

Set these under **Settings → Secrets and variables → Actions** (repository secrets). Values are never committed.

| Secret | Required | Purpose |
| --- | --- | --- |
| `AWS_ACCESS_KEY_ID` | yes (to publish) | IAM access key for the staging account |
| `AWS_SECRET_ACCESS_KEY` | yes (to publish) | Matching secret key |

IAM for the publish principal needs at least ECR auth + push on `ai-employee-api` / `ai-employee-worker` / `ai-employee-portal` in `ap-southeast-2` (repos must already exist from a prior `terraform apply`). Region is fixed to **`ap-southeast-2`** in the workflow.

If either secret is empty/missing, the workflow **skips push** and reports success — same “no credentials → no live AWS” rule as local/CI mocks.

## Apply

```bash
cd infra/terraform

cp staging.tfvars.example staging.tfvars
# Edit staging.tfvars: optional image tag/URI pins, acm_certificate_arn, sizing.

# Local state (default). For remote state: uncomment backend in versions.tf,
# copy backend.hcl.example → backend.hcl, then:
#   terraform init -backend-config=backend.hcl
terraform init

terraform plan -var-file=staging.tfvars -out=tfplan
# Review carefully — NAT, RDS, ALB, Fargate, ECR are billable.

terraform apply tfplan
```

Equivalent using a gitignored `terraform.tfvars` copy of the example also works (`cp staging.tfvars.example terraform.tfvars`). Prefer `-var-file=staging.tfvars` so the staging intent is explicit.

## After apply

1. **pgvector** — connect to RDS and run:
   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   ```
2. **Secrets** — replace `REPLACE_ME` fields in `ai-employee/shared/app`; set `PUBLIC_WEBHOOK_BASE_URL` to the ALB (or custom DNS) base URL.
3. **Images** — build + push to ECR (section above). Force a new ECS deployment if tasks started before the push:
   ```bash
   aws ecs update-service --force-new-deployment --region ap-southeast-2 \
     --cluster "$(terraform output -raw ecs_cluster_name)" \
     --service "$(terraform output -json ecs_service_names | jq -r '.api')"
   # repeat for worker + portal
   ```
4. **HTTPS (optional)** — see [Optional ACM HTTPS](#optional-acm-https) below; until a cert ARN is set the ALB is HTTP `:80` only.
5. **Bedrock** — confirm model access for the two IDs above in `ap-southeast-2`.
6. **Migrations** — once api/worker images run against RDS, run the app migrate path (`pnpm migrate` against `DATABASE_URL`, or a one-shot task using the api image).

Useful outputs:

```bash
terraform output alb_dns_name
terraform output alb_https_enabled
terraform output alb_base_url
terraform output secrets_database_url_name
terraform output secrets_app_shared_name
terraform output ecs_service_names
terraform output ecr_repository_urls
terraform output container_images
terraform output pgvector_note
```

## Optional ACM HTTPS

Default staging ALB is **HTTP-only on :80**. Set `acm_certificate_arn` to attach an HTTPS `:443` listener (portal default + `/v1/*` + `/healthz` → api). HTTP stays up for smoke; there is no forced redirect.

1. In **ACM `ap-southeast-2`**, request (or import) a certificate for your staging hostname. DNS validation is preferred.
2. Wait until the cert status is **Issued**.
3. In gitignored `staging.tfvars`:

```hcl
acm_certificate_arn = "arn:aws:acm:ap-southeast-2:ACCOUNT_ID:certificate/CERTIFICATE_ID"
```

Leave it as `""` (the example default) for HTTP-only. Wrong-region ARNs fail the Terraform variable validation — certs must be in Sydney.

4. Re-apply (`terraform plan -var-file=staging.tfvars` then `apply`). No live apply from CI or agents without AWS credentials.
5. Point DNS (Route53/other) at `terraform output -raw alb_dns_name`, then set `PUBLIC_WEBHOOK_BASE_URL` to the HTTPS origin (Twilio/webhooks need HTTPS).

```bash
terraform output alb_https_enabled   # true once ARN is set
terraform output -raw alb_base_url   # https://… when enabled, else http://…
```

## Post-apply smoke

Only after ECR images + secrets + (optional) Bedrock access. Empty ECR repos will leave tasks failing to pull.

```bash
BASE="$(terraform output -raw alb_base_url)"   # http until ACM; https once attached

# ALB → api target group routes /healthz and /v1/*
curl -sf "${BASE}/healthz" | jq .

# With real api image + Postgres: expect persistence=postgres
# curl -sf "${BASE}/healthz" | jq '.ok, .persistence'

# Portal default listener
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
| GitHub Actions `CI` → `terraform` job | `fmt -check`, `init -backend=false`, `validate` — **no AWS** |
| GitHub Actions `CI` → `docker` job | Dockerfile presence + `hadolint-lite` + api build-smoke — **no AWS / no ECR push** |
| GitHub Actions `ECR publish` | Secrets-gated build/push of api/worker/portal — **no-op success** when `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` unset; push only when both are set |
| This runbook | `plan` / `apply` / `destroy` + manual ECR push — **requires AWS** |

Do not add `terraform plan` / `apply` to CI. ECR push is allowed only via the secrets-gated `ECR publish` workflow (or this manual runbook).

## Related

- `infra/terraform/README.md` — module layout + short plan notes  
- `infra/terraform/staging.tfvars.example` — safe placeholders + image names  
- `apps/*/Dockerfile` — buildable images for api / worker / portal  
- `docs/trust-plane.md` — residency + secret naming  
- `docs/local-dev.md` — Compose path (no Terraform)
