variable "force_delete" {
  description = "Allow terraform destroy to delete repos that still contain images (staging-friendly)."
  type        = bool
  default     = true
}

variable "tags" {
  type    = map(string)
  default = {}
}
