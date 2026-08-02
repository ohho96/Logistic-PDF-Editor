#!/usr/bin/env bash
# Removes staging resources left behind when LogisticPdfEditorStack rolls back
# but RETAIN policies keep DynamoDB tables and the PDF S3 bucket.
set -euo pipefail

REGION="${AWS_REGION:-us-west-2}"
STACK_NAME="LogisticPdfEditorStack"

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
BUCKET="logistic-pdf-editor-${ACCOUNT_ID}"

TABLES=(
  logistic-pdf-Documents
  logistic-pdf-DocumentVersions
  logistic-pdf-UserRoles
  logistic-pdf-AuditLog
  logistic-pdf-Drivers
  logistic-pdf-DriverInvites
)

echo "==> Region: ${REGION}, account: ${ACCOUNT_ID}"

STACK_STATUS="$(aws cloudformation describe-stacks \
  --stack-name "${STACK_NAME}" \
  --region "${REGION}" \
  --query 'Stacks[0].StackStatus' \
  --output text 2>/dev/null || echo NONE)"

if [[ "${STACK_STATUS}" != "NONE" && "${STACK_STATUS}" != "DELETE_COMPLETE" ]]; then
  echo "==> Deleting CloudFormation stack ${STACK_NAME} (status: ${STACK_STATUS})"
  aws cloudformation delete-stack --stack-name "${STACK_NAME}" --region "${REGION}"
  echo "    Waiting for stack delete..."
  aws cloudformation wait stack-delete-complete --stack-name "${STACK_NAME}" --region "${REGION}"
else
  echo "==> No active CloudFormation stack to delete"
fi

for table in "${TABLES[@]}"; do
  if aws dynamodb describe-table --table-name "${table}" --region "${REGION}" >/dev/null 2>&1; then
    echo "==> Deleting DynamoDB table ${table}"
    aws dynamodb delete-table --table-name "${table}" --region "${REGION}" >/dev/null
    aws dynamodb wait table-not-exists --table-name "${table}" --region "${REGION}"
  else
    echo "    (skip) ${table} not found"
  fi
done

if aws s3api head-bucket --bucket "${BUCKET}" >/dev/null 2>&1; then
  echo "==> Emptying S3 bucket s3://${BUCKET}"
  aws s3 rm "s3://${BUCKET}" --recursive --region "${REGION}" || true
  echo "==> Deleting S3 bucket s3://${BUCKET}"
  aws s3 rb "s3://${BUCKET}" --region "${REGION}" || true
else
  echo "    (skip) bucket ${BUCKET} not found"
fi

echo ""
echo "Cleanup complete. Redeploy with: ./infra/scripts/deploy-staging.sh"
