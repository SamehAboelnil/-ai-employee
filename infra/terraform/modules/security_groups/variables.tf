variable "name" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "api_port" {
  type    = number
  default = 3001
}

variable "portal_port" {
  type    = number
  default = 3000
}

variable "tags" {
  type    = map(string)
  default = {}
}
