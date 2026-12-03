variable "name" {
  type = string
}

variable "shared_prefix" {
  description = "Secrets Manager path prefix (e.g. ai-employee/shared)."
  type        = string
}

variable "database_url" {
  type      = string
  sensitive = true
}

variable "recovery_window_in_days" {
  type    = number
  default = 0 # staging scaffold: allow immediate delete/recreate
}

variable "tags" {
  type    = map(string)
  default = {}
}
