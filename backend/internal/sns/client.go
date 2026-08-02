package sns

import (
	"context"
	"fmt"
	"log"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/sns"
	"github.com/aws/aws-sdk-go-v2/service/sns/types"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/phone"
)

type Client struct {
	cfg *config.Config
	sns *sns.Client
}

func New(cfg *config.Config) (*Client, error) {
	c := &Client{cfg: cfg}
	if cfg.SNSTopicARN != "" || !cfg.IsDevelopment {
		awsCfg, err := awsconfig.LoadDefaultConfig(context.Background(), awsconfig.WithRegion(cfg.AWSRegion))
		if err != nil {
			return nil, fmt.Errorf("load aws config: %w", err)
		}
		c.sns = sns.NewFromConfig(awsCfg)
	}
	return c, nil
}

func (c *Client) SendDriverInviteSMS(ctx context.Context, phoneNumber, message string) error {
	if c.cfg.IsDevelopment && c.cfg.SNSTopicARN == "" {
		log.Printf("[DEV SMS to %s]: %s", phone.MaskPhoneNumber(phoneNumber), message)
		return nil
	}

	if c.sns == nil {
		awsCfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion(c.cfg.AWSRegion))
		if err != nil {
			return fmt.Errorf("load aws config: %w", err)
		}
		c.sns = sns.NewFromConfig(awsCfg)
	}

	if c.cfg.SNSTopicARN != "" {
		if _, err := c.sns.Publish(ctx, &sns.PublishInput{
			TopicArn: aws.String(c.cfg.SNSTopicARN),
			Message:  aws.String(message),
			Subject:  aws.String("Document signing request"),
			MessageAttributes: map[string]types.MessageAttributeValue{
				"phoneNumber": {
					DataType:    aws.String("String"),
					StringValue: aws.String(phoneNumber),
				},
			},
		}); err != nil {
			return fmt.Errorf("publish sns topic message: %w", err)
		}
		return nil
	}

	if _, err := c.sns.Publish(ctx, &sns.PublishInput{
		PhoneNumber: aws.String(phoneNumber),
		Message:     aws.String(message),
	}); err != nil {
		return fmt.Errorf("publish sns sms: %w", err)
	}

	return nil
}

func (c *Client) SendOTPSMSDevOnly(ctx context.Context, phoneNumber, code string) error {
	message := fmt.Sprintf("Your Logistic PDF Editor login code is %s. It expires in 5 minutes.", code)
	log.Printf("[DEV OTP to %s]: %s", phone.MaskPhoneNumber(phoneNumber), code)

	if c.cfg.SNSTopicARN != "" || !c.cfg.IsDevelopment {
		return c.SendDriverInviteSMS(ctx, phoneNumber, message)
	}
	return nil
}
