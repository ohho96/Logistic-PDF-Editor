import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import type { Construct } from "constructs";

const infraRoot = path.dirname(fileURLToPath(import.meta.url));

// Deploying under your own domain? Set SITE_DOMAIN and HOSTED_ZONE_ID
// (your Route 53 public hosted zone for that domain) before ./infra/scripts/deploy.sh.
// The defaults below are the original ohho96.com deployment.
export const SITE_DOMAIN = process.env.SITE_DOMAIN ?? "ohho96.com";
export const PDF_HOST = `pdf.${SITE_DOMAIN}`;
export const AUTH_HOST = `auth.${SITE_DOMAIN}`;
export const HOSTED_ZONE_ID = process.env.HOSTED_ZONE_ID ?? "Z10219532OGBSN4ZMEUYI";

if (process.env.SITE_DOMAIN && !process.env.HOSTED_ZONE_ID) {
  throw new Error("SITE_DOMAIN is set, so HOSTED_ZONE_ID must be set too (Route 53 hosted zone for that domain).");
}

function spaErrorResponses(): cloudfront.ErrorResponse[] {
  return [
    {
      httpStatus: 403,
      responseHttpStatus: 200,
      responsePagePath: "/index.html",
      ttl: cdk.Duration.minutes(1),
    },
    {
      httpStatus: 404,
      responseHttpStatus: 200,
      responsePagePath: "/index.html",
      ttl: cdk.Duration.minutes(1),
    },
  ];
}

export class StaticSiteStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const hostedZone = route53.HostedZone.fromHostedZoneAttributes(this, "HostedZone", {
      hostedZoneId: HOSTED_ZONE_ID,
      zoneName: SITE_DOMAIN,
    });

    const certificate = new acm.DnsValidatedCertificate(this, "SiteCertificate", {
      domainName: SITE_DOMAIN,
      subjectAlternativeNames: [`www.${SITE_DOMAIN}`],
      hostedZone,
      region: "us-east-1",
    });

    const siteBucket = new s3.Bucket(this, "SiteBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const distribution = new cloudfront.Distribution(this, "Cdn", {
      comment: "ohho96 company hub",
      domainNames: [SITE_DOMAIN, `www.${SITE_DOMAIN}`],
      certificate,
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
    });

    const apexA = new route53.ARecord(this, "ApexA", {
      zone: hostedZone,
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)),
    });
    new route53.AaaaRecord(this, "ApexAaaa", {
      zone: hostedZone,
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)),
    });
    new route53.ARecord(this, "WwwA", {
      zone: hostedZone,
      recordName: "www",
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)),
    });
    new route53.AaaaRecord(this, "WwwAaaa", {
      zone: hostedZone,
      recordName: "www",
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)),
    });

    new s3deploy.BucketDeployment(this, "DeployWebsite", {
      sources: [s3deploy.Source.asset(path.resolve(infraRoot, "../hub"))],
      destinationBucket: siteBucket,
      distribution,
      distributionPaths: ["/*"],
    });

    const userPool = new cognito.UserPool(this, "UserPool", {
      userPoolName: "ohho96-users",
      selfSignUpEnabled: false,
      signInAliases: { username: true, email: true },
      autoVerify: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true },
      },
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const pdfRedirectUri = `https://${PDF_HOST}/callback`;
    const pdfLogoutUri = `https://${PDF_HOST}/`;

    const pdfClient = userPool.addClient("PdfAppClient", {
      userPoolClientName: PDF_HOST,
      generateSecret: false,
      preventUserExistenceErrors: true,
      authFlows: {
        userSrp: true,
        userPassword: true,
      },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: [pdfRedirectUri],
        logoutUrls: [pdfLogoutUri],
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
    });

    const authCertificate = new acm.DnsValidatedCertificate(this, "AuthCertificate", {
      domainName: AUTH_HOST,
      hostedZone,
      region: "us-east-1",
    });

    const hostedUi = userPool.addDomain("HostedUi", {
      customDomain: {
        domainName: AUTH_HOST,
        certificate: authCertificate,
      },
    });
    hostedUi.node.addDependency(apexA);

    new route53.ARecord(this, "AuthA", {
      zone: hostedZone,
      recordName: "auth",
      target: route53.RecordTarget.fromAlias(new targets.UserPoolDomainTarget(hostedUi)),
    });
    new route53.AaaaRecord(this, "AuthAaaa", {
      zone: hostedZone,
      recordName: "auth",
      target: route53.RecordTarget.fromAlias(new targets.UserPoolDomainTarget(hostedUi)),
    });

    const pdfCertificate = new acm.DnsValidatedCertificate(this, "PdfCertificate", {
      domainName: PDF_HOST,
      hostedZone,
      region: "us-east-1",
    });

    const pdfBucket = new s3.Bucket(this, "PdfBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const pdfDistribution = new cloudfront.Distribution(this, "PdfCdn", {
      comment: "ohho96 PDF editor",
      domainNames: [PDF_HOST],
      certificate: pdfCertificate,
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(pdfBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
      errorResponses: spaErrorResponses(),
    });

    new route53.ARecord(this, "PdfA", {
      zone: hostedZone,
      recordName: "pdf",
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(pdfDistribution)),
    });
    new route53.AaaaRecord(this, "PdfAaaa", {
      zone: hostedZone,
      recordName: "pdf",
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(pdfDistribution)),
    });

    new s3deploy.BucketDeployment(this, "DeployPdf", {
      sources: [
        s3deploy.Source.asset(path.resolve(infraRoot, "../../web/dist")),
        s3deploy.Source.jsonData("config.json", {
          userPoolId: userPool.userPoolId,
          clientId: pdfClient.userPoolClientId,
          authDomain: AUTH_HOST,
          redirectUri: pdfRedirectUri,
          logoutUri: pdfLogoutUri,
        }),
      ],
      destinationBucket: pdfBucket,
      distribution: pdfDistribution,
      distributionPaths: ["/*"],
    });

    new cdk.CfnOutput(this, "HubUrl", {
      value: `https://${SITE_DOMAIN}`,
    });
    new cdk.CfnOutput(this, "WwwUrl", {
      value: `https://www.${SITE_DOMAIN}`,
    });
    new cdk.CfnOutput(this, "PdfUrl", {
      value: `https://${PDF_HOST}`,
    });
    new cdk.CfnOutput(this, "HostedUiUrl", {
      value: `https://${AUTH_HOST}`,
    });
    new cdk.CfnOutput(this, "HostedUiDomain", {
      value: AUTH_HOST,
      exportName: "Ohho96HostedUiDomain",
    });
    new cdk.CfnOutput(this, "UserPoolId", {
      value: userPool.userPoolId,
      exportName: "Ohho96UserPoolId",
    });
    new cdk.CfnOutput(this, "UserPoolArn", {
      value: userPool.userPoolArn,
      exportName: "Ohho96UserPoolArn",
    });
    new cdk.CfnOutput(this, "PdfAppClientId", {
      value: pdfClient.userPoolClientId,
    });
    new cdk.CfnOutput(this, "WebUrl", {
      value: `https://${PDF_HOST}`,
    });
    new cdk.CfnOutput(this, "CloudFrontUrl", {
      value: `https://${pdfDistribution.distributionDomainName}`,
    });
  }
}
