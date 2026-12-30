import prisma from "./prisma";

async function seed() {
  // Delete existing configs first
  await prisma.providerConfig.deleteMany();

  // Insert provider configs with priority order
  await prisma.providerConfig.createMany({
    data: [
      {
        provider: "openai",
        priority: 1,
        isEnabled: true,
        costPer1kInput: 0.000001,
        costPer1kOutput: 0.000002,
      },
      {
        provider: "mistral",
        priority: 2,
        isEnabled: true,
        costPer1kInput: 0.000001,
        costPer1kOutput: 0.000002,
      },
    ],
  });

  // Old keys still say "gemini", so rename it to "mistral"
  const keys = await prisma.apiKey.findMany();

  for (const key of keys) {
    const allowedProviders = key.allowedProviders.map((name) =>
      name === "gemini" ? "mistral" : name
    );
    await prisma.apiKey.update({ where: { id: key.id }, data: { allowedProviders } });
  }

  console.log("Providers seeded successfully");
}

seed();