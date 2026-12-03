import nodemailer from 'nodemailer';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';

export type NotificationEventKey =
  | 'ACCOUNT_REGISTERED'
  | 'BOOKING_CREATED'
  | 'RESERVATION_EXPIRING'
  | 'RESERVATION_EXPIRED'
  | 'PAYMENT_SUBMITTED'
  | 'PAYMENT_VERIFIED'
  | 'PAYMENT_REJECTED'
  | 'FINAL_PAYMENT_VERIFIED'
  | 'PLANTS_READY'
  | 'DISPATCH_COMPLETED'
  | 'DELIVERY_COMPLETED'
  | 'CANCELLATION_DECIDED'
  | 'REFUND_COMPLETED';

const DEFAULT_TEMPLATES: Record<
  NotificationEventKey,
  { en: { title: string; body: string }; hi: { title: string; body: string } }
> = {
  ACCOUNT_REGISTERED: {
    en: {
      title: 'Welcome to Kishtwar Gold Nuts LLP',
      body: 'Your account has been created. Please verify your email address to manage bookings.',
    },
    hi: {
      title: 'किश्तवाड़ गोल्ड नट्स एलएलपी में आपका स्वागत है',
      body: 'आपका खाता बन गया है। अपनी बुकिंग प्रबंधित करने के लिए कृपया अपना ईमेल सत्यापित करें।',
    },
  },
  BOOKING_CREATED: {
    en: {
      title: 'Booking Created — 24h Reservation Active',
      body: 'Your plant booking has been created. Please pay the 10% advance and upload proof within 24 hours.',
    },
    hi: {
      title: 'बुकिंग बन गई है — 24 घंटे का आरक्षण सक्रिय',
      body: 'आपकी पौधों की बुकिंग बन गई है। कृपया 24 घंटे के भीतर 10% अग्रिम भुगतान करें और प्रमाण अपलोड करें।',
    },
  },
  RESERVATION_EXPIRING: {
    en: {
      title: 'Reservation Expiring Soon',
      body: 'Your 24-hour plant reservation is approaching expiry. Submit payment proof to retain your plants.',
    },
    hi: {
      title: 'आरक्षण जल्द समाप्त हो रहा है',
      body: 'आपका 24 घंटे का पौधा आरक्षण समाप्त होने वाला है। अपने पौधे सुरक्षित रखने के लिए भुगतान प्रमाण जमा करें।',
    },
  },
  RESERVATION_EXPIRED: {
    en: {
      title: 'Booking Reservation Expired',
      body: 'Your unpaid booking reservation expired after 24 hours and plants were released.',
    },
    hi: {
      title: 'बुकिंग आरक्षण समाप्त हो गया',
      body: 'आपका अवैतनिक बुकिंग आरक्षण 24 घंटे बाद समाप्त हो गया और पौधे मुक्त कर दिए गए।',
    },
  },
  PAYMENT_SUBMITTED: {
    en: {
      title: 'Payment Proof Received',
      body: 'We have received your payment proof. Verification by our finance team is pending.',
    },
    hi: {
      title: 'भुगतान प्रमाण प्राप्त हुआ',
      body: 'हमें आपका भुगतान प्रमाण प्राप्त हो गया है। हमारी वित्त टीम द्वारा सत्यापन लंबित है।',
    },
  },
  PAYMENT_VERIFIED: {
    en: {
      title: 'Payment Verified — Booking Confirmed',
      body: 'Your advance payment has been verified and your booking is now confirmed.',
    },
    hi: {
      title: 'भुगतान सत्यापित — बुकिंग की पुष्टि हो गई',
      body: 'आपका अग्रिम भुगतान सत्यापित हो गया है और आपकी बुकिंग की पुष्टि हो गई है।',
    },
  },
  PAYMENT_REJECTED: {
    en: {
      title: 'Payment Proof Rejected',
      body: 'Your submitted payment proof could not be verified. Please check remarks and resubmit.',
    },
    hi: {
      title: 'भुगतान प्रमाण अस्वीकृत',
      body: 'आपका जमा किया गया भुगतान प्रमाण सत्यापित नहीं हो सका। कृपया टिप्पणी देखें और पुनः जमा करें।',
    },
  },
  FINAL_PAYMENT_VERIFIED: {
    en: {
      title: 'Full Payment Verified — Financially Cleared',
      body: '100% of your booking amount is verified. Your booking is financially cleared for dispatch.',
    },
    hi: {
      title: 'पूर्ण भुगतान सत्यापित — डिस्पैच के लिए स्वीकृत',
      body: 'आपकी बुकिंग की 100% राशि सत्यापित हो गई है। आपकी बुकिंग डिस्पैच के लिए आर्थिक रूप से स्वीकृत है।',
    },
  },
  PLANTS_READY: {
    en: {
      title: 'Your Walnut Plants Are Ready',
      body: 'Your allocated plants have passed quality inspection and are ready for dispatch.',
    },
    hi: {
      title: 'आपके अखरोट के पौधे तैयार हैं',
      body: 'आपके आवंटित पौधे गुणवत्ता जांच में उत्तीर्ण हो गए हैं और डिस्पैच के लिए तैयार हैं।',
    },
  },
  DISPATCH_COMPLETED: {
    en: {
      title: 'Plants Dispatched',
      body: 'Your walnut plants have been dispatched. View transport and tracking details in your account.',
    },
    hi: {
      title: 'पौधे डिस्पैच कर दिए गए',
      body: 'आपके अखरोट के पौधे डिस्पैच कर दिए गए हैं। अपने खाते में परिवहन और ट्रैकिंग विवरण देखें।',
    },
  },
  DELIVERY_COMPLETED: {
    en: {
      title: 'Delivery Completed',
      body: 'Your plant delivery has been confirmed as completed. Thank you for choosing Kishtwar Gold Nuts LLP.',
    },
    hi: {
      title: 'डिलीवरी पूर्ण हुई',
      body: 'आपके पौधों की डिलीवरी पूर्ण हो गई है। किश्तवाड़ गोल्ड नट्स एलएलपी को चुनने के लिए धन्यवाद।',
    },
  },
  CANCELLATION_DECIDED: {
    en: {
      title: 'Cancellation Request Updated',
      body: 'Your booking cancellation request has been reviewed. Check your account for details.',
    },
    hi: {
      title: 'रद्दीकरण अनुरोध अद्यतन',
      body: 'आपके बुकिंग रद्दीकरण अनुरोध की समीक्षा कर ली गई है। विवरण के लिए अपना खाता देखें।',
    },
  },
  REFUND_COMPLETED: {
    en: {
      title: 'Refund Completed',
      body: 'Your approved refund has been processed and recorded.',
    },
    hi: {
      title: 'रिफंड पूर्ण हुआ',
      body: 'आपका स्वीकृत रिफंड संसाधित और दर्ज कर दिया गया है।',
    },
  },
};

export async function dispatchNotification(params: {
  recipientId: string;
  recipientEmail?: string;
  eventKey: NotificationEventKey;
  language?: 'en' | 'hi';
  channel?: 'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'SMS';
  dedupeKey?: string;
}) {
  const lang = params.language === 'hi' ? 'hi' : 'en';
  const channel = params.channel ?? 'IN_APP';
  const tpl = DEFAULT_TEMPLATES[params.eventKey][lang];

  if (params.dedupeKey) {
    const existing = await prisma.notification.findUnique({ where: { dedupeKey: params.dedupeKey } });
    if (existing) return existing;
  }

  const notification = await prisma.notification.create({
    data: {
      recipientId: params.recipientId,
      eventKey: params.eventKey,
      channel,
      language: lang,
      title: tpl.title,
      body: tpl.body,
      status: channel === 'IN_APP' ? 'DELIVERED' : 'PENDING',
      dedupeKey: params.dedupeKey,
    },
  });

  if (channel === 'EMAIL') {
    if (env.emailProvider === 'disabled' || !env.smtpHost || !params.recipientEmail) {
      await prisma.notificationDeliveryAttempt.create({
        data: {
          notificationId: notification.id,
          provider: env.emailProvider,
          status: 'AWAITING_CONFIGURATION',
          providerResponse: { reason: 'SMTP/SES credentials or recipient email not configured.' },
        },
      });
      await prisma.notification.update({
        where: { id: notification.id },
        data: { status: 'AWAITING_CONFIGURATION' },
      });
      return notification;
    }

    try {
      const transporter = nodemailer.createTransport({
        host: env.smtpHost,
        port: env.smtpPort,
        secure: env.smtpPort === 465,
        auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
      });
      const info = await transporter.sendMail({
        from: env.emailFrom,
        to: params.recipientEmail,
        subject: tpl.title,
        text: tpl.body,
      });
      await prisma.notificationDeliveryAttempt.create({
        data: {
          notificationId: notification.id,
          provider: env.emailProvider,
          status: 'SENT',
          providerResponse: { messageId: info.messageId },
        },
      });
      await prisma.notification.update({
        where: { id: notification.id },
        data: { status: 'SENT' },
      });
    } catch (err) {
      await prisma.notificationDeliveryAttempt.create({
        data: {
          notificationId: notification.id,
          provider: env.emailProvider,
          status: 'FAILED',
          providerResponse: { error: err instanceof Error ? err.message : 'Email send failed' },
        },
      });
      await prisma.notification.update({
        where: { id: notification.id },
        data: { status: 'FAILED' },
      });
    }
  } else if (channel === 'WHATSAPP' || channel === 'SMS') {
    await prisma.notificationDeliveryAttempt.create({
      data: {
        notificationId: notification.id,
        provider: channel === 'WHATSAPP' ? env.whatsappProvider : env.smsProvider,
        status: 'AWAITING_CONFIGURATION',
        providerResponse: { reason: `${channel} provider credentials are not configured.` },
      },
    });
    await prisma.notification.update({
      where: { id: notification.id },
      data: { status: 'AWAITING_CONFIGURATION' },
    });
  }

  return notification;
}
