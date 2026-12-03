variable "aws_region" {
  description = "AWS region (AU residency default)."
  type        = string
  default     = "ap-southeast-2"
}

variable "environment" {
  description = "Environment name (staging scaffold target)."
  type        = string
  default     = "staging"
}

variable "name_prefix" {
  description = "Resource name prefix."
  type        = string
  default     = "ai-employee"
}

variable "vpc_cidr" {
  description = "VPC CIDR."
  type        = string
  default     = "10.40.0.0/16"
}

variable "az_count" {
  description = "How many AZs to use (2+ for RDS Multi-AZ)."
  type        = number
  default     = 2
}

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.medium"
}

variable "db_name" {
  description = "Postgres database name."
  type        = string
  default     = "ai_employee"
}

variable "db_username" {
  description = "Postgres master username."
  type        = string
  default     = "ai_employee"
}

variable "db_allocated_storage_gb" {
  description = "RDS allocated storage (GB)."
  type        = number
  default     = 50
}

variable "db_multi_az" {
  description = "Enable RDS Multi-AZ."
  type        = bool
  default     = false
}

variable "container_image_tag" {
  description = "Tag appended to module.ecr repository URLs when container_image_* overrides are empty."
  type        = string
  default     = "latest"
}

variable "container_image_api" {
  description = "Optional full image URI for the Fastify API. Empty = ECR repo ai-employee-api:<tag>."
  type        = string
  default     = null
}

variable "container_image_worker" {
  description = "Optional full image URI for the worker. Empty = ECR repo ai-employee-worker:<tag>."
  type        = string
  default     = null
}

variable "container_image_portal" {
  description = "Optional full image URI for the Next.js portal. Empty = ECR repo ai-employee-portal:<tag>."
  type        = string
  default     = null
}

variable "api_cpu" {
  type    = number
  default = 512
}

variable "api_memory" {
  type    = number
  default = 1024
}

variable "worker_cpu" {
  type    = number
  default = 512
}

variable "worker_memory" {
  type    = number
  default = 1024
}

variable "portal_cpu" {
  type    = number
  default = 512
}

variable "portal_memory" {
  type    = number
  default = 1024
}

variable "api_desired_count" {
  type    = number
  default = 1
}

variable "worker_desired_count" {
  type    = number
  default = 1
}

variable "portal_desired_count" {
  type    = number
  default = 1
}

variable "enable_nat_gateway" {
  description = "Create a NAT gateway for private-subnet egress (costly; keep true for private ECS tasks)."
  type        = bool
  default     = true
}

variable "acm_certificate_arn" {
  description = "Optional ACM cert ARN (ap-southeast-2) for an ALB HTTPS :443 listener. Empty string = HTTP-only ALB on :80 (default staging)."
  type        = string
  default     = ""

  validation {
    condition = (
      trimspace(var.acm_certificate_arn) == "" ||
      can(regex("^arn:aws:acm:ap-southeast-2:[0-9]{12}:certificate/.+", trimspace(var.acm_certificate_arn)))
    )
    error_message = "acm_certificate_arn must be empty or an ACM ARN in ap-southeast-2 (arn:aws:acm:ap-southeast-2:ACCOUNT:certificate/…)."
  }
}

variable "bedrock_chat_model_id" {
  description = "Bedrock Claude model ID (Sydney)."
  type        = string
  default     = "anthropic.claude-3-5-sonnet-20241022-v2:0"
}

variable "bedrock_embed_model_id" {
  description = "Bedrock embedding model ID (Sydney)."
  type        = string
  default     = "amazon.titan-embed-text-v2:0"
}
