import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecrAssets from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as elasticache from "aws-cdk-lib/aws-elasticache";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as sns from "aws-cdk-lib/aws-sns";
import { Construct } from "constructs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(currentDir, "..", "..");

export class LogisticPdfStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const desiredCount = Number(this.node.tryGetContext("desiredCount") ?? 1);
    const webDistPath = path.join(repoRoot, "web", "dist");

    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: 1,
    });

    const pdfBucket = new s3.Bucket(this, "PdfBucket", {
      bucketName: `logistic-pdf-editor-${this.account}`,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      lifecycleRules: [
        {
          prefix: "snapshots/",
          expiration: cdk.Duration.days(90),
        },
      ],
    });

    const documentsTable = new dynamodb.Table(this, "Documents", {
      tableName: "logistic-pdf-Documents",
      partitionKey: { name: "documentId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const versionsTable = new dynamodb.Table(this, "DocumentVersions", {
      tableName: "logistic-pdf-DocumentVersions",
      partitionKey: { name: "versionId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    versionsTable.addGlobalSecondaryIndex({
      indexName: "documentId-index",
      partitionKey: { name: "documentId", type: dynamodb.AttributeType.STRING },
    });

    const userRolesTable = new dynamodb.Table(this, "UserRoles", {
      tableName: "logistic-pdf-UserRoles",
      partitionKey: { name: "documentId", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "userId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    userRolesTable.addGlobalSecondaryIndex({
      indexName: "userId-index",
      partitionKey: { name: "userId", type: dynamodb.AttributeType.STRING },
    });

    const auditLogTable = new dynamodb.Table(this, "AuditLog", {
      tableName: "logistic-pdf-AuditLog",
      partitionKey: { name: "documentId", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "auditId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const driversTable = new dynamodb.Table(this, "Drivers", {
      tableName: "logistic-pdf-Drivers",
      partitionKey: { name: "phoneNumber", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const driverInvitesTable = new dynamodb.Table(this, "DriverInvites", {
      tableName: "logistic-pdf-DriverInvites",
      partitionKey: { name: "inviteId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "expiresAtEpoch",
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    driverInvitesTable.addGlobalSecondaryIndex({
      indexName: "documentId-index",
      partitionKey: { name: "documentId", type: dynamodb.AttributeType.STRING },
    });

    const driverNotificationsTopic = new sns.Topic(this, "DriverNotificationsTopic", {
      topicName: "logistic-pdf-driver-notifications",
      displayName: "Logistic PDF Driver Notifications",
    });

    const cognitoSmsExternalId = "logistic-pdf-cognito-sms";

    const cognitoSmsRole = new iam.Role(this, "CognitoSmsRole", {
      assumedBy: new iam.ServicePrincipal("cognito-idp.amazonaws.com", {
        conditions: {
          StringEquals: {
            "sts:ExternalId": cognitoSmsExternalId,
          },
        },
      }),
      inlinePolicies: {
        CognitoSmsPublish: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              sid: "CognitoSmsPublish",
              actions: ["sns:Publish"],
              resources: ["*"],
            }),
          ],
        }),
      },
    });

    const userPool = new cognito.UserPool(this, "UserPool", {
      userPoolName: "logistic-pdf-users",
      selfSignUpEnabled: false,
      signInAliases: { phone: true, email: true },
      autoVerify: { phone: true, email: true },
      standardAttributes: {
        phoneNumber: { required: false, mutable: true },
        email: { required: false, mutable: true },
      },
      customAttributes: {
        role: new cognito.StringAttribute({ mutable: true }),
      },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
      },
      accountRecovery: cognito.AccountRecovery.PHONE_WITHOUT_MFA_AND_EMAIL,
      smsRole: cognitoSmsRole,
      smsRoleExternalId: cognitoSmsExternalId,
    });

    userPool.node.addDependency(cognitoSmsRole);

    const userPoolClient = userPool.addClient("WebClient", {
      authFlows: {
        userPassword: true,
        userSrp: true,
        custom: true,
      },
      generateSecret: false,
      enableTokenRevocation: true,
      preventUserExistenceErrors: true,
    });

    const cfnUserPool = userPool.node.defaultChild as cognito.CfnUserPool;
    cfnUserPool.addPropertyOverride("Policies.SignInPolicy.AllowedFirstAuthFactors", [
      "PASSWORD",
      "SMS_OTP",
    ]);

    const cfnClient = userPoolClient.node.defaultChild as cognito.CfnUserPoolClient;
    cfnClient.explicitAuthFlows = [
      "ALLOW_USER_SRP_AUTH",
      "ALLOW_USER_PASSWORD_AUTH",
      "ALLOW_CUSTOM_AUTH",
      "ALLOW_REFRESH_TOKEN_AUTH",
      "ALLOW_USER_AUTH",
    ];

    const redisSubnetGroup = new elasticache.CfnSubnetGroup(this, "RedisSubnetGroup", {
      description: "Subnet group for ElastiCache Redis",
      subnetIds: vpc.privateSubnets.map((s) => s.subnetId),
      cacheSubnetGroupName: "logistic-pdf-redis-subnet",
    });

    const redisSecurityGroup = new ec2.SecurityGroup(this, "RedisSecurityGroup", {
      vpc,
      description: "Security group for ElastiCache Redis",
      allowAllOutbound: true,
    });

    const redisCluster = new elasticache.CfnCacheCluster(this, "RedisCluster", {
      cacheNodeType: "cache.t3.micro",
      engine: "redis",
      numCacheNodes: 1,
      clusterName: "logistic-pdf-redis",
      vpcSecurityGroupIds: [redisSecurityGroup.securityGroupId],
      cacheSubnetGroupName: redisSubnetGroup.cacheSubnetGroupName,
    });

    redisCluster.addDependency(redisSubnetGroup);

    const cluster = new ecs.Cluster(this, "Cluster", {
      vpc,
      clusterName: "logistic-pdf-cluster",
      containerInsights: true,
    });

    const backendLogGroup = new logs.LogGroup(this, "BackendLogGroup", {
      logGroupName: "/logistic-pdf/backend",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const backendImage = new ecrAssets.DockerImageAsset(this, "BackendImage", {
      directory: path.join(repoRoot, "backend"),
      platform: ecrAssets.Platform.LINUX_AMD64,
    });

    const taskDefinition = new ecs.FargateTaskDefinition(this, "BackendTask", {
      memoryLimitMiB: 512,
      cpu: 256,
    });

    const backendContainer = taskDefinition.addContainer("Backend", {
      image: ecs.ContainerImage.fromDockerImageAsset(backendImage),
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: "backend",
        logGroup: backendLogGroup,
      }),
      environment: {
        NODE_ENV: "production",
        PORT: "3001",
        WS_PORT: "8080",
        AWS_REGION: this.region,
        S3_BUCKET: pdfBucket.bucketName,
        DYNAMODB_TABLE_PREFIX: "logistic-pdf",
        COGNITO_USER_POOL_ID: userPool.userPoolId,
        COGNITO_CLIENT_ID: userPoolClient.userPoolClientId,
        REDIS_URL: `redis://${redisCluster.attrRedisEndpointAddress}:${redisCluster.attrRedisEndpointPort}`,
        SNS_TOPIC_ARN: driverNotificationsTopic.topicArn,
        ALLOW_DEV_AUTH: this.node.tryGetContext("allowDevAuth") === "true" ? "true" : "false",
      },
    });

    backendContainer.addPortMappings(
      { containerPort: 3001 },
      { containerPort: 8080 },
    );

    const backendSecurityGroup = new ec2.SecurityGroup(this, "BackendSecurityGroup", {
      vpc,
      description: "Security group for Go backend tasks",
      allowAllOutbound: true,
    });

    const backendService = new ecs.FargateService(this, "BackendService", {
      cluster,
      serviceName: "logistic-pdf-backend",
      taskDefinition,
      desiredCount,
      assignPublicIp: false,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [backendSecurityGroup],
    });

    const apiAlb = new elbv2.ApplicationLoadBalancer(this, "ApiLoadBalancer", {
      vpc,
      internetFacing: true,
      loadBalancerName: "logistic-pdf-api",
    });

    const apiListener = apiAlb.addListener("ApiListener", {
      port: 80,
      open: true,
    });

    apiListener.addTargets("ApiTargets", {
      port: 3001,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [
        backendService.loadBalancerTarget({
          containerName: "Backend",
          containerPort: 3001,
        }),
      ],
      healthCheck: {
        path: "/health",
        healthyHttpCodes: "200",
      },
    });

    const wsAlb = new elbv2.ApplicationLoadBalancer(this, "WsLoadBalancer", {
      vpc,
      internetFacing: true,
      loadBalancerName: "logistic-pdf-ws",
    });

    wsAlb.setAttribute("idle_timeout.timeout_seconds", "3600");

    const wsListener = wsAlb.addListener("WsListener", {
      port: 80,
      open: true,
    });

    wsListener.addTargets("WsTargets", {
      port: 8080,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [
        backendService.loadBalancerTarget({
          containerName: "Backend",
          containerPort: 8080,
        }),
      ],
      healthCheck: {
        path: "/health",
        healthyHttpCodes: "200",
      },
    });

    backendSecurityGroup.connections.allowFrom(apiAlb, ec2.Port.tcp(3001));
    backendSecurityGroup.connections.allowFrom(wsAlb, ec2.Port.tcp(8080));

    redisSecurityGroup.addIngressRule(
      backendSecurityGroup,
      ec2.Port.tcp(6379),
      "Allow backend tasks to connect to Redis",
    );

    pdfBucket.grantReadWrite(taskDefinition.taskRole);
    documentsTable.grantReadWriteData(taskDefinition.taskRole);
    versionsTable.grantReadWriteData(taskDefinition.taskRole);
    userRolesTable.grantReadWriteData(taskDefinition.taskRole);
    auditLogTable.grantReadWriteData(taskDefinition.taskRole);
    driversTable.grantReadWriteData(taskDefinition.taskRole);
    driverInvitesTable.grantReadWriteData(taskDefinition.taskRole);
    driverNotificationsTopic.grantPublish(taskDefinition.taskRole);

    userPool.grant(
      taskDefinition.taskRole,
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminSetUserPassword",
      "cognito-idp:AdminUpdateUserAttributes",
      "cognito-idp:ListUsers",
      "cognito-idp:AdminGetUser",
      "cognito-idp:InitiateAuth",
      "cognito-idp:RespondToAuthChallenge",
    );

    const wsDistribution = new cloudfront.Distribution(this, "WsDistribution", {
      comment: "Logistic PDF WebSocket (wss)",
      defaultBehavior: {
        origin: new origins.LoadBalancerV2Origin(wsAlb, {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
      },
    });

    backendContainer.addEnvironment(
      "WS_URL",
      `wss://${wsDistribution.distributionDomainName}`,
    );

    const webBucket = new s3.Bucket(this, "WebBucket", {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      autoDeleteObjects: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const webOrigin = origins.S3BucketOrigin.withOriginAccessControl(webBucket);

    const webDistribution = new cloudfront.Distribution(this, "WebDistribution", {
      comment: "Logistic PDF web app",
      defaultBehavior: {
        origin: webOrigin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
      additionalBehaviors: {
        "/api/*": {
          origin: new origins.LoadBalancerV2Origin(apiAlb, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
        },
      },
      defaultRootObject: "index.html",
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.minutes(5),
        },
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.minutes(5),
        },
      ],
    });

    backendContainer.addEnvironment(
      "WEB_BASE_URL",
      `https://${webDistribution.distributionDomainName}`,
    );

    const webDeployment = new s3deploy.BucketDeployment(this, "WebDeployment", {
      sources: [
        s3deploy.Source.asset(webDistPath),
        s3deploy.Source.jsonData("config.json", {
          wsUrl: `wss://${wsDistribution.distributionDomainName}`,
          apiUrl: "/api",
        }),
      ],
      destinationBucket: webBucket,
      distribution: webDistribution,
      distributionPaths: ["/*", "/config.json"],
    });

    webDeployment.node.addDependency(wsDistribution);

    new cdk.CfnOutput(this, "WebUrl", {
      value: `https://${webDistribution.distributionDomainName}`,
      description: "Staging web app (CloudFront)",
    });

    new cdk.CfnOutput(this, "WebSocketUrl", {
      value: `wss://${wsDistribution.distributionDomainName}`,
      description: "WebSocket URL for browser clients",
    });

    new cdk.CfnOutput(this, "ApiLoadBalancerDns", {
      value: apiAlb.loadBalancerDnsName,
      description: "REST API ALB DNS (also proxied at /api on WebUrl)",
    });

    new cdk.CfnOutput(this, "WsLoadBalancerDns", {
      value: wsAlb.loadBalancerDnsName,
      description: "WebSocket ALB DNS (use WebSocketUrl wss via CloudFront)",
    });

    new cdk.CfnOutput(this, "UserPoolId", {
      value: userPool.userPoolId,
    });

    new cdk.CfnOutput(this, "UserPoolClientId", {
      value: userPoolClient.userPoolClientId,
    });

    new cdk.CfnOutput(this, "PdfBucketName", {
      value: pdfBucket.bucketName,
    });

    new cdk.CfnOutput(this, "RedisEndpoint", {
      value: redisCluster.attrRedisEndpointAddress,
    });

    new cdk.CfnOutput(this, "DriverNotificationsTopicArn", {
      value: driverNotificationsTopic.topicArn,
      description: "SNS topic for driver invite SMS notifications",
    });

    new cdk.CfnOutput(this, "DriversTableName", {
      value: driversTable.tableName,
    });
  }
}
