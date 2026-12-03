terraform {
  required_version = "= 1.10.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 5.84.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "= 3.6.3"
    }
  }

  # Remote state is optional. CI uses `terraform init -backend=false`.
  # Copy backend.hcl.example → backend.hcl and run:
  #   terraform init -backend-config=backend.hcl
  # backend "s3" {}
}
