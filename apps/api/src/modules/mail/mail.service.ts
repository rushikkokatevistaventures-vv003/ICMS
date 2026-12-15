import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;
  private readonly fromAddress: string;

  constructor(private readonly config: ConfigService) {
    const provider = this.config.get<string>('MAIL_PROVIDER', 'smtp');
    this.fromAddress = this.config.get<string>('SMTP_FROM', 'no-reply@icms.local');

    if (provider === 'smtp' && this.config.get<string>('NODE_ENV') !== 'test') {
      const user = this.config.get<string>('SMTP_USER', '');
      const pass = this.config.get<string>('SMTP_PASS', '');
      this.transporter = nodemailer.createTransport({
        host: this.config.get<string>('SMTP_HOST', 'localhost'),
        port: this.config.get<number>('SMTP_PORT', 1025),
        secure: this.config.get<boolean>('SMTP_SECURE', false),
        ...(user ? { auth: { user, pass } } : {}),
      });
    } else {
      this.transporter = null;
    }
  }

  async sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
    if (!this.transporter) {
      this.logger.log(`Mail transporter disabled/test mode; skipped reset email to ${to}`);
      return;
    }

    await this.transporter.sendMail({
      from: this.fromAddress,
      to,
      subject: 'ICMS Password Reset Request',
      text: `A password reset was requested for your ICMS account.\n\nUse this single-use link within 15 minutes:\n${resetUrl}\n\nIf you did not request this, please ignore this email.`,
    });
  }
}
