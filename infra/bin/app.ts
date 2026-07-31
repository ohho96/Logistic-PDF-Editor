#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { LogisticPdfStack } from "../lib/logistic-pdf-stack.js";

const app = new cdk.App();

new LogisticPdfStack(app, "LogisticPdfEditorStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
  },
  description: "Logistic PDF Editor - ECS Fargate, Redis, S3, DynamoDB, Cognito",
});
