variable "name" {
  type = string
}

variable "aws_region" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type = list(string)
}

variable "private_subnet_ids" {
  type = list(string)
}

variable "alb_security_group_id" {
  type = string
}

variable "api_security_group_id" {
  type = string
}

variable "worker_security_group_id" {
  type = string
}

variable "portal_security_group_id" {
  type = string
}

variable "execution_role_arn" {
  type = string
}

variable "task_role_arn" {
  type = string
}

variable "database_url_secret_arn" {
  type = string
}

variable "s3_bucket_id" {
  type = string
}

variable "api_image" {
  type = string
}

variable "worker_image" {
  type = string
}

variable "portal_image" {
  type = string
}

variable "api_cpu" {
  type = number
}

variable "api_memory" {
  type = number
}

variable "worker_cpu" {
  type = number
}

variable "worker_memory" {
  type = number
}

variable "portal_cpu" {
  type = number
}

variable "portal_memory" {
  type = number
}

variable "api_desired_count" {
  type = number
}

variable "worker_desired_count" {
  type = number
}

variable "portal_desired_count" {
  type = number
}

variable "api_port" {
  type    = number
  default = 3001
}

variable "worker_port" {
  type    = number
  default = 3002
}

variable "portal_port" {
  type    = number
  default = 3000
}

variable "acm_certificate_arn" {
  description = "Optional ACM cert ARN. Non-empty attaches HTTPS :443 (+ API path rule); empty keeps HTTP-only."
  type        = string
  default     = ""
}

variable "bedrock_chat_model_id" {
  type = string
}

variable "bedrock_embed_model_id" {
  type = string
}

variable "tags" {
  type    = map(string)
  default = {}
}
