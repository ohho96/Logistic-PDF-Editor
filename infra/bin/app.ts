import * as cdk from "aws-cdk-lib";
import type { Construct } from "constructs";
import { StaticSiteStack } from "../lib/static-site-stack.js";

const app = new cdk.App();

new StaticSiteStack(app, "Ohho96WebStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "us-west-2",
  },
});
