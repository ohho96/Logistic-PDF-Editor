import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ecsPatterns from "aws-cdk-lib/aws-ecs-patterns";
import * as elasticache from "aws-cdk-lib/aws-elasticache";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as iam from "aws-cdk-lib/aws-iam";
import * as sns from "aws-cdk-lib/aws-sns";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";

export class LogisticPdfStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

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

    const cognitoSmsRole = new iam.Role(this, "CognitoSmsRole", {
      roleName: "logistic-pdf-cognito-sms",
      assumedBy: new iam.ServicePrincipal("cognito-idp.amazonaws.com", {
        conditions: {
          StringEquals: {
            "sts:ExternalId": "logistic-pdf-cognito-sms",
          },
        },
      }),
    });

    cognitoSmsRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["sns:Publish"],
        resources: ["*"],
      }),
    );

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
      smsRoleExternalId: "logistic-pdf-cognito-sms",
    });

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

    const logGroup = new logs.LogGroup(this, "ServerLogGroup", {
      logGroupName: "/logistic-pdf/server",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const fargateService = new ecsPatterns.ApplicationLoadBalancedFargateService(
      this,
      "WebSocketService",
      {
        cluster,
        serviceName: "logistic-pdf-ws",
        desiredCount: 2,
        taskImageOptions: {
          image: ecs.ContainerImage.fromRegistry("node:20-alpine"),
          containerPort: 8080,
          environment: {
            NODE_ENV: "production",
            AWS_REGION: this.region,
            S3_BUCKET: pdfBucket.bucketName,
            DYNAMODB_TABLE_PREFIX: "logistic-pdf",
            COGNITO_USER_POOL_ID: userPool.userPoolId,
            COGNITO_CLIENT_ID: userPoolClient.userPoolClientId,
            REDIS_URL: `redis://${redisCluster.attrRedisEndpointAddress}:${redisCluster.attrRedisEndpointPort}`,
          },
          logDriver: ecs.LogDrivers.awsLogs({
            streamPrefix: "ws-server",
            logGroup,
          }),
        },
        publicLoadBalancer: true,
        assignPublicIp: false,
        taskSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      },
    );

    fargateService.targetGroup.configureHealthCheck({
      path: "/health",
      healthyHttpCodes: "200",
    });

    fargateService.loadBalancer.setAttribute(
      "idle_timeout.timeout_seconds",
      "3600",
    );

    pdfBucket.grantReadWrite(fargateService.taskDefinition.taskRole);
    documentsTable.grantReadWriteData(fargateService.taskDefinition.taskRole);
    versionsTable.grantReadWriteData(fargateService.taskDefinition.taskRole);
    userRolesTable.grantReadWriteData(fargateService.taskDefinition.taskRole);
    auditLogTable.grantReadWriteData(fargateService.taskDefinition.taskRole);
    driversTable.grantReadWriteData(fargateService.taskDefinition.taskRole);
    driverInvitesTable.grantReadWriteData(fargateService.taskDefinition.taskRole);

    driverNotificationsTopic.grantPublish(fargateService.taskDefinition.taskRole);

    userPool.grant(
      fargateService.taskDefinition.taskRole,
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminSetUserPassword",
      "cognito-idp:AdminUpdateUserAttributes",
      "cognito-idp:ListUsers",
    );

    redisSecurityGroup.addIngressRule(
      fargateService.service.connections.securityGroups[0],
      ec2.Port.tcp(6379),
      "Allow ECS tasks to connect to Redis",
    );

    const apiLogGroup = new logs.LogGroup(this, "ApiLogGroup", {
      logGroupName: "/logistic-pdf/api",
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const webBaseUrl = this.node.tryGetContext("webBaseUrl") as string | undefined;

    const apiService = new ecsPatterns.ApplicationLoadBalancedFargateService(
      this,
      "ApiService",
      {
        cluster,
        serviceName: "logistic-pdf-api",
        desiredCount: 2,
        taskImageOptions: {
          image: ecs.ContainerImage.fromRegistry("node:20-alpine"),
          containerPort: 3001,
          environment: {
            NODE_ENV: "production",
            PORT: "3001",
            AWS_REGION: this.region,
            S3_BUCKET: pdfBucket.bucketName,
            DYNAMODB_TABLE_PREFIX: "logistic-pdf",
            COGNITO_USER_POOL_ID: userPool.userPoolId,
            COGNITO_CLIENT_ID: userPoolClient.userPoolClientId,
            WS_URL: `ws://${fargateService.loadBalancer.loadBalancerDnsName}`,
            SNS_TOPIC_ARN: driverNotificationsTopic.topicArn,
            WEB_BASE_URL: webBaseUrl ?? `https://${fargateService.loadBalancer.loadBalancerDnsName}`,
            ALLOW_DEV_AUTH: "false",
          },
          logDriver: ecs.LogDrivers.awsLogs({
            streamPrefix: "api",
            logGroup: apiLogGroup,
          }),
        },
        publicLoadBalancer: true,
        assignPublicIp: false,
        taskSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      },
    );

    apiService.targetGroup.configureHealthCheck({
      path: "/health",
      healthyHttpCodes: "200",
    });

    pdfBucket.grantReadWrite(apiService.taskDefinition.taskRole);
    documentsTable.grantReadWriteData(apiService.taskDefinition.taskRole);
    versionsTable.grantReadWriteData(apiService.taskDefinition.taskRole);
    userRolesTable.grantReadWriteData(apiService.taskDefinition.taskRole);
    auditLogTable.grantReadWriteData(apiService.taskDefinition.taskRole);
    driversTable.grantReadWriteData(apiService.taskDefinition.taskRole);
    driverInvitesTable.grantReadWriteData(apiService.taskDefinition.taskRole);
    driverNotificationsTopic.grantPublish(apiService.taskDefinition.taskRole);

    userPool.grant(
      apiService.taskDefinition.taskRole,
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminSetUserPassword",
      "cognito-idp:AdminUpdateUserAttributes",
      "cognito-idp:ListUsers",
      "cognito-idp:AdminGetUser",
      "cognito-idp:InitiateAuth",
      "cognito-idp:RespondToAuthChallenge",
    );

    new cdk.CfnOutput(this, "LoadBalancerDns", {
      value: fargateService.loadBalancer.loadBalancerDnsName,
      description: "WebSocket server ALB DNS",
    });

    new cdk.CfnOutput(this, "ApiLoadBalancerDns", {
      value: apiService.loadBalancer.loadBalancerDnsName,
      description: "REST API ALB DNS",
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
