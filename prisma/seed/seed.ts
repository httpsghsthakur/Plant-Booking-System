import { PrismaClient, SeasonStatus, CustomerCategory } from '@prisma/client';
import { hash } from '@node-rs/argon2';

/**
 * DEVELOPMENT SEED ONLY.
 * Never run automatically in production.
 */
const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed in production environment.');
  }

  console.log('Seeding Kishtwar Gold Nuts LLP development database...');

  // 1. Permissions & Roles
  const permissionCodes = [
    'dashboard:view',
    'booking:view',
    'booking:create',
    'booking:amend',
    'booking:cancel',
    'payment:view',
    'payment:verify',
    'payment:reverse',
    'refund:view',
    'refund:approve',
    'refund:verify',
    'customer:view',
    'customer:create',
    'customer:merge',
    'inventory:view',
    'inventory:manage',
    'dispatch:view',
    'dispatch:create',
    'dispatch:deliver',
    'import:manage',
    'analytics:view',
    'reports:export',
    'settings:manage',
    'team:manage',
    'audit:view',
  ];

  const permissions = await Promise.all(
    permissionCodes.map((code) =>
      prisma.permission.upsert({
        where: { code },
        update: {},
        create: { code, description: `Permission for ${code}` },
      })
    )
  );
  const permMap = new Map(permissions.map((p) => [p.code, p.id]));

  const roleDefs: Array<{ code: string; name: string; perms: string[] }> = [
    { code: 'SUPER_ADMIN', name: 'Super Administrator', perms: permissionCodes },
    {
      code: 'BOOKING_MANAGER',
      name: 'Booking Manager',
      perms: ['dashboard:view', 'booking:view', 'booking:create', 'booking:amend', 'booking:cancel', 'customer:view', 'customer:create'],
    },
    {
      code: 'FINANCE_MANAGER',
      name: 'Finance Manager',
      perms: ['dashboard:view', 'booking:view', 'payment:view', 'payment:verify', 'payment:reverse', 'refund:view', 'refund:approve', 'refund:verify', 'analytics:view', 'reports:export'],
    },
    {
      code: 'INVENTORY_MANAGER',
      name: 'Inventory Manager',
      perms: ['dashboard:view', 'inventory:view', 'inventory:manage'],
    },
    {
      code: 'DISPATCH_MANAGER',
      name: 'Dispatch Manager',
      perms: ['dashboard:view', 'booking:view', 'dispatch:view', 'dispatch:create', 'dispatch:deliver'],
    },
    {
      code: 'ANALYST',
      name: 'Analyst',
      perms: ['dashboard:view', 'analytics:view', 'reports:export'],
    },
    {
      code: 'SUPPORT_STAFF',
      name: 'Support Staff',
      perms: ['dashboard:view', 'booking:view', 'customer:view'],
    },
  ];

  for (const r of roleDefs) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name },
      create: { code: r.code, name: r.name },
    });
    for (const pCode of r.perms) {
      const pId = permMap.get(pCode);
      if (pId) {
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: pId } },
          update: {},
          create: { roleId: role.id, permissionId: pId },
        });
      }
    }
  }

  // 2. Super Admin User (Dev only)
  const adminPasswordHash = await hash('Admin@KGNuts2026!');
  const adminUser = await prisma.user.upsert({
    where: { email: 'admin@kishtwargoldnuts.local' },
    update: {},
    create: {
      email: 'admin@kishtwargoldnuts.local',
      passwordHash: adminPasswordHash,
      fullName: 'Kishtwar Gold Nuts Admin',
      mobile: '+91-9999900001',
      emailVerifiedAt: new Date(),
      isStaff: true,
      preferredLang: 'en',
    },
  });

  const superAdminRole = await prisma.role.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: adminUser.id, roleId: superAdminRole.id } },
    update: {},
    create: { userId: adminUser.id, roleId: superAdminRole.id },
  });

  // 3. Company Profile & Payment Account (Configurable)
  const existingProfile = await prisma.companyProfile.findFirst();
  if (!existingProfile) {
    await prisma.companyProfile.create({
      data: {
        legalName: 'Kishtwar Gold Nuts LLP',
        brandName: 'Kishtwar Gold Nuts',
        tagline: 'High-Altitude Grafted Walnut Plants from Kishtwar',
        taglineHi: 'किश्तवाड़ से उच्च-ऊंचाई वाले कलमी अखरोट के पौधे',
        email: 'bookings@kishtwargoldnuts.example',
        phone: '+91-9419000000',
        whatsapp: '+91-9419000000',
        address: 'Kishtwar, Jammu & Kashmir 182204, India',
        addressHi: 'किश्तवाड़, जम्मू और कश्मीर 182204, भारत',
        isConfigured: false,
      },
    });
  }

  const existingPayAcc = await prisma.paymentAccount.findFirst();
  if (!existingPayAcc) {
    await prisma.paymentAccount.create({
      data: {
        label: 'Primary Official Nursery Account (Configure Before Production)',
        upiId: 'kgnuts.configure@upi',
        bankName: 'Configure Bank Name in Admin Settings',
        accountName: 'Kishtwar Gold Nuts LLP',
        accountNumber: 'CONFIGURE-IN-ADMIN',
        ifscCode: 'CONFIGURE01',
        isActive: true,
      },
    });
  }

  // 4. Policy Version
  await prisma.policyVersion.upsert({
    where: { versionCode: 'v1.0-2026' },
    update: {},
    create: {
      versionCode: 'v1.0-2026',
      title: 'Booking, Advance, Full-Payment & Cancellation Policy (v1.0)',
      titleHi: 'बुकिंग, अग्रिम, पूर्ण-भुगतान और रद्दीकरण नीति (v1.0)',
      contentEn:
        '1. Minimum 10% advance payment verification is required to confirm any booking.\n2. Unpaid reservations expire automatically after 24 hours.\n3. 100% verified payment is mandatory before dispatch or self-pickup.\n4. Cancellations and refunds are subject to administrative review.',
      contentHi:
        '1. किसी भी बुकिंग की पुष्टि के लिए न्यूनतम 10% अग्रिम भुगतान का सत्यापन आवश्यक है।\n2. अवैतनिक आरक्षण 24 घंटे के बाद स्वतः समाप्त हो जाते हैं।\n3. डिस्पैच या सेल्फ-पिकअप से पहले 100% सत्यापित भुगतान अनिवार्य है।\n4. रद्दीकरण और रिफंड प्रशासनिक समीक्षा के अधीन हैं।',
      isCurrent: true,
    },
  });

  // 5. Nursery Location
  const mainNursery = await prisma.nurseryLocation.upsert({
    where: { code: 'KGN-KISHTWAR-01' },
    update: {},
    create: {
      code: 'KGN-KISHTWAR-01',
      name: 'Kishtwar Central Walnut Nursery',
      nameHi: 'किश्तवाड़ केंद्रीय अखरोट नर्सरी',
      state: 'Jammu & Kashmir',
      district: 'Kishtwar',
      address: 'Upper Kishtwar Valley, J&K 182204',
    },
  });

  // 6. Season
  const season = await prisma.season.upsert({
    where: { code: 'WINTER-2026-27' },
    update: {},
    create: {
      code: 'WINTER-2026-27',
      name: 'Winter Planting Season 2026–27',
      nameHi: 'शीतकालीन रोपण सत्र 2026–27',
      financialYear: '2026-27',
      status: SeasonStatus.OPEN,
      bookingOpensAt: new Date('2026-09-01T00:00:00Z'),
      bookingClosesAt: new Date('2027-02-28T23:59:59Z'),
      finalPaymentOpensAt: new Date('2026-12-01T00:00:00Z'),
      finalPaymentDeadline: new Date('2027-01-15T23:59:59Z'),
      expectedDispatchStart: new Date('2026-12-15T00:00:00Z'),
      expectedDispatchEnd: new Date('2027-01-31T23:59:59Z'),
      publicAnnouncementEn: 'Pre-booking open with 10% verified advance. Dispatch begins mid-December per seasonal schedule.',
      publicAnnouncementHi: '10% सत्यापित अग्रिम के साथ प्री-बुकिंग खुली है। मौसमी कार्यक्रम के अनुसार डिस्पैच दिसंबर के मध्य से शुरू होगा।',
    },
  });

  // 7. Walnut Varieties + Fixed Prices + Inventory
  const varieties = [
    {
      slug: 'chandler-grafted-walnut',
      varietyCode: 'WAL-CHANDLER',
      name: 'Chandler Grafted Walnut',
      nameHi: 'चैंडलर कलमी अखरोट',
      botanicalName: 'Juglans regia (cv. Chandler)',
      category: 'Lateral-Bearing Grafted Walnut',
      description: 'High-yielding lateral-bearing walnut cultivar grafted on hardy local rootstock, prized for light-colored kernels and thin shells.',
      descriptionHi: 'मजबूत स्थानीय रूटस्टॉक पर कलम किया गया उच्च उपज वाला चैंडलर अखरोट, हल्के रंग की गिरी और पतले छिलके के लिए प्रसिद्ध।',
      plantAge: '1 Year Grafted (2-year rootstock)',
      rootstockInfo: 'Kishtwar Indigenous Juglans regia seedling rootstock',
      climaticConditions: 'Temperate Himalayan & Sub-Himalayan zones (1,200m – 2,400m ASL)',
      plantingGuide: 'Dig 3x3x3 ft pits 4 weeks before planting. Space 6m x 6m for high density or 8m x 8m standard.',
      plantingGuideHi: 'रोपण से 4 सप्ताह पहले 3x3x3 फीट के गड्ढे खोदें। मानक दूरी 8m x 8m रखें।',
      expectedFruitingInfo: 'Year 3–4 post-transplanting under standard orchard care',
      pricePaise: BigInt(70000), // ₹700.00
      physicalQty: 25000,
    },
    {
      slug: 'franquette-grafted-walnut',
      varietyCode: 'WAL-FRANQUETTE',
      name: 'Franquette Grafted Walnut',
      nameHi: 'फ्रैंक्वेट कलमी अखरोट',
      botanicalName: 'Juglans regia (cv. Franquette)',
      category: 'Late-Blooming Pollinizer Walnut',
      description: 'Late-leafing French cultivar ideal as a pollinizer for Chandler and suited to frost-prone high-altitude valleys.',
      descriptionHi: 'देर से खिलने वाली किस्म, चैंडलर के लिए उत्तम परागणकर्ता और पाला-प्रवण ऊंचाई वाले क्षेत्रों के लिए उपयुक्त।',
      plantAge: '1 Year Grafted',
      rootstockInfo: 'Kishtwar Indigenous Juglans regia seedling rootstock',
      climaticConditions: 'High-altitude temperate zones (1,400m – 2,600m ASL)',
      plantingGuide: 'Plant at 10% pollinizer ratio alongside Chandler rows.',
      plantingGuideHi: 'चैंडलर की कतारों के साथ 10% परागणकर्ता अनुपात में लगाएं।',
      expectedFruitingInfo: 'Year 4–5 post-transplanting',
      pricePaise: BigInt(65000), // ₹650.00
      physicalQty: 12000,
    },
    {
      slug: 'sulaiman-kashmiri-kagzi',
      varietyCode: 'WAL-KAGZI',
      name: 'Kishtwar Kagzi Grafted Walnut',
      nameHi: 'किश्तवाड़ कागज़ी कलमी अखरोट',
      botanicalName: 'Juglans regia (Kishtwar Selection)',
      category: 'Paper-Shell Heritage Selection',
      description: 'Selected Kishtwar paper-shell walnut known for rich oil content, sweet kernel flavor, and cold hardiness.',
      descriptionHi: 'किश्तवाड़ का चयनित कागज़ी अखरोट, उच्च तेल सामग्री और मीठे स्वाद के लिए प्रसिद्ध।',
      plantAge: '1 Year Grafted',
      rootstockInfo: 'Kishtwar Indigenous Juglans regia',
      climaticConditions: '1,300m – 2,500m ASL',
      plantingGuide: 'Ensure well-drained loamy soil; avoid waterlogging.',
      plantingGuideHi: 'अच्छी जल निकासी वाली दोमट मिट्टी में लगाएं; जलभराव से बचें।',
      expectedFruitingInfo: 'Year 3–4 post-transplanting',
      pricePaise: BigInt(75000), // ₹750.00
      physicalQty: 15000,
    },
  ];

  for (const v of varieties) {
    const pv = await prisma.plantVariety.upsert({
      where: { slug: v.slug },
      update: {},
      create: {
        slug: v.slug,
        varietyCode: v.varietyCode,
        name: v.name,
        nameHi: v.nameHi,
        botanicalName: v.botanicalName,
        category: v.category,
        description: v.description,
        descriptionHi: v.descriptionHi,
        plantAge: v.plantAge,
        rootstockInfo: v.rootstockInfo,
        climaticConditions: v.climaticConditions,
        plantingGuide: v.plantingGuide,
        plantingGuideHi: v.plantingGuideHi,
        expectedFruitingInfo: v.expectedFruitingInfo,
        minBookingQty: 10,
        maxBookingQty: 5000,
      },
    });

    await prisma.seasonVariety.upsert({
      where: { seasonId_plantVarietyId: { seasonId: season.id, plantVarietyId: pv.id } },
      update: { isBookable: true },
      create: { seasonId: season.id, plantVarietyId: pv.id, isBookable: true },
    });

    await prisma.seasonPrice.upsert({
      where: {
        seasonId_plantVarietyId_isActive: {
          seasonId: season.id,
          plantVarietyId: pv.id,
          isActive: true,
        },
      },
      update: { unitPricePaise: v.pricePaise },
      create: {
        seasonId: season.id,
        plantVarietyId: pv.id,
        unitPricePaise: v.pricePaise,
        configuredBy: adminUser.id,
        isActive: true,
      },
    });

    await prisma.inventoryBalance.upsert({
      where: {
        nurseryLocationId_seasonId_plantVarietyId: {
          nurseryLocationId: mainNursery.id,
          seasonId: season.id,
          plantVarietyId: pv.id,
        },
      },
      update: {},
      create: {
        nurseryLocationId: mainNursery.id,
        seasonId: season.id,
        plantVarietyId: pv.id,
        projectedQty: v.physicalQty + 5000,
        physicalQty: v.physicalQty,
        qualityApprovedQty: v.physicalQty,
        safetyBufferQty: 500,
      },
    });
  }

  // 8. Sample Dev Customer
  const custPasswordHash = await hash('Farmer@2026!');
  const custUser = await prisma.user.upsert({
    where: { email: 'farmer.demo@kishtwargoldnuts.local' },
    update: {},
    create: {
      email: 'farmer.demo@kishtwargoldnuts.local',
      passwordHash: custPasswordHash,
      fullName: 'Ramesh Kumar Sharma',
      mobile: '+91-9816000001',
      emailVerifiedAt: new Date(),
      isStaff: false,
      preferredLang: 'en',
    },
  });

  const cust = await prisma.customer.upsert({
    where: { publicReference: 'KGN-CUST-0001' },
    update: {},
    create: {
      publicReference: 'KGN-CUST-0001',
      fullName: 'Ramesh Kumar Sharma',
      email: 'farmer.demo@kishtwargoldnuts.local',
      mobile: '+91-9816000001',
      category: CustomerCategory.INDIVIDUAL_FARMER,
      registrationSource: 'DEV_SEED',
    },
  });

  await prisma.customerAccountLink.upsert({
    where: { customerId_userId: { customerId: cust.id, userId: custUser.id } },
    update: {},
    create: { customerId: cust.id, userId: custUser.id, linkedBy: 'DEV_SEED' },
  });

  console.log('Development seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
