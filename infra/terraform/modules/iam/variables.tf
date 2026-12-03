variable "name" {
  type = string
}

variable "aws_region" {
  type = string
}

variable "aws_account_id" {
  type = string
}

variable "s3_bucket_arn" {
  type = string
}

variable "database_url_secret_arn" {
  type = string
}

variable "app_shared_secret_arn" {
  type = string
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
