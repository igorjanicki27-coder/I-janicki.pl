import { runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { collection, db, doc, getDoc, getDocs, ensureFirmyAdminSession } from './firebase.js?v=20';
import { loadFirmPostCollections } from './post-storage.js?v=14';
import { migratePublicationTabs } from './publication-schedule.mjs';
import { publicationSlug } from './routes.mjs?v=4';

const indexRef = doc(db, 'firmy_publications', 'index');
const companyRef = (firmId) => doc(db, 'firmy_publications', 'index', 'companies', firmId);
const companiesRef = collection(db, 'firmy_publications', 'index', 'companies');

export async function loadPublicationCompanies() {
  await ensureFirmyAdminSession();
  return (await getDoc(indexRef)).data()?.companies || [];
}

export async function loadPublicationTabs(firmId) {
  const snapshot = await getDoc(companyRef(firmId));
  if (!snapshot.exists()) throw new Error('Nie udało się odczytać harmonogramów firmy.');
  return snapshot.data().tabs;
}

export async function loadPublicationSchedules() {
  const { docs } = await getDocs(companiesRef);
  return new Map(docs.map((snapshot) => [snapshot.id, snapshot.data().tabs]));
}

export async function addPublicationCompany(firm, name) {
  const legacy = await loadFirmPostCollections(firm, { readOnly: true });
  const tabs = migratePublicationTabs(legacy.tabs, legacy.posts);
  const baseSlug = publicationSlug(name);

  return runTransaction(db, async (transaction) => {
    const index = await transaction.get(indexRef);
    const companies = index.data()?.companies || [];
    const existing = companies.find((company) => company.firmId === firm.id);
    if (existing) return existing.slug;

    const slugs = new Set(companies.map((company) => company.slug));
    let slug = baseSlug;
    for (let suffix = 2; slugs.has(slug); suffix += 1) slug = `${baseSlug}-${suffix}`;

    transaction.set(indexRef, { companies: [...companies, { firmId: firm.id, slug }] });
    transaction.set(companyRef(firm.id), { tabs });
    return slug;
  });
}

export async function updatePublicationTabs(firmId, change) {
  const reference = companyRef(firmId);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists()) throw new Error('Nie udało się odczytać harmonogramów firmy.');
    const tabs = change(snapshot.data().tabs);
    transaction.update(reference, { tabs });
    return tabs;
  });
}
