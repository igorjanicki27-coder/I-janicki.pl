import fs from 'node:fs/promises'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, writeBatch } from 'firebase/firestore'
import { get, ref, set } from 'firebase/database'

const directory = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(directory, '..', '..')
const projectId = 'demo-i-janicki'
const owner = { uid: 'owner-1', email: 'client@example.com' }
const stranger = { uid: 'owner-2', email: 'other@example.com' }
const master = { uid: 'master-1', email: 'kontakt@i-janicki.pl' }
const passwordSession = { sign_in_provider: 'password', identities: {} }
const panelAdminUid = 'niB4sSHEUwhGXSoA3h79QqXWnsT2'
const previousFirmaAdminUid = 'sFc2S47Nm7MWomL1NWym84fBLIf1'
const panelAdmin = { email: 'firma-admin@example.com', email_verified: true, firebase: passwordSession }
const deviceId = 'CLIENT-PC-ABC123'
let environment

function inventoryMetadata(ownerUid = owner.uid) {
  return {
    reportId: deviceId,
    ownerUid,
    deviceId,
    capturedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_100,
    schemaVersion: 1,
    installedAppsCount: 0,
    installedAppsChunkCount: 1,
    windowsUpdatesCount: 0,
    windowsUpdatesChunkCount: 1
  }
}

async function seedApprovedDevice() {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'devices', deviceId), {
      ownerUid: owner.uid,
      ownerEmail: owner.email,
      approvalStatus: 'approved',
      updateChannel: 'stable'
    })
  })
}

before(async () => {
  const [firestoreRules, databaseRules] = await Promise.all([
    fs.readFile(path.join(projectRoot, 'firestore.rules'), 'utf8'),
    fs.readFile(path.join(projectRoot, 'database.rules.json'), 'utf8')
  ])
  environment = await initializeTestEnvironment({
    projectId,
    firestore: { rules: firestoreRules },
    database: { rules: databaseRules }
  })
})

beforeEach(async () => {
  await environment.clearFirestore()
  await environment.clearDatabase()
  await seedApprovedDevice()
})

after(async () => {
  await environment.cleanup()
})

test('dane panelu Firma wymagają potwierdzonego konta administratora zalogowanego hasłem', async () => {
  const state = ['firmy_settings', 'state']
  const firm = ['firmy_clients', 'company']
  const attachment = ['attachments', 'invoice-pdf']
  const oldSession = ['firmy_sessions', 'previous-admin']
  const oldSettings = ['firmy_settings', 'auth']
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await Promise.all([
      setDoc(doc(db, ...state), { state: '{}' }),
      setDoc(doc(db, ...firm), { name: 'Firma' }),
      setDoc(doc(db, ...attachment), { id: 'invoice-pdf' }),
      setDoc(doc(db, ...oldSession), { role: 'admin' }),
      setDoc(doc(db, ...oldSettings), { pinHash: 'old-hash' }),
    ])
  })

  const admin = environment.authenticatedContext(panelAdminUid, panelAdmin).firestore()
  await assertSucceeds(getDoc(doc(admin, ...state)))
  await assertSucceeds(updateDoc(doc(admin, ...state), { state: '{"firms":[]}' }))
  await assertSucceeds(getDoc(doc(admin, ...firm)))
  await assertSucceeds(getDoc(doc(admin, ...attachment)))
  await assertFails(getDoc(doc(admin, ...oldSettings)))
  await assertFails(getDoc(doc(admin, ...oldSession)))

  const denied = [
    environment.unauthenticatedContext(),
    environment.authenticatedContext('previous-admin', { firebase: { sign_in_provider: 'anonymous', identities: {} } }),
    environment.authenticatedContext(master.uid, { ...panelAdmin, email: master.email }),
    environment.authenticatedContext(stranger.uid, panelAdmin),
    environment.authenticatedContext(previousFirmaAdminUid, panelAdmin),
    environment.authenticatedContext(panelAdminUid, { ...panelAdmin, email_verified: false }),
    environment.authenticatedContext(panelAdminUid, { ...panelAdmin, firebase: { sign_in_provider: 'google.com', identities: {} } }),
  ]
  for (const context of denied) {
    const db = context.firestore()
    await assertFails(getDoc(doc(db, ...state)))
    await assertFails(updateDoc(doc(db, ...state), { state: '{}' }))
    await assertFails(getDoc(doc(db, ...firm)))
    await assertFails(getDoc(doc(db, ...attachment)))
    await assertFails(setDoc(doc(db, 'firmy_sessions', 'previous-admin'), { role: 'admin' }))
  }
})

test('harmonogramy publikacji można odczytać i aktualizować tylko w sesji administratora', async () => {
  const index = ['firmy_publications', 'index']
  const admin = environment.authenticatedContext(panelAdminUid, panelAdmin).firestore()
  const client = environment.authenticatedContext(owner.uid, { ...panelAdmin, email: owner.email }).firestore()
  const anonymous = environment.unauthenticatedContext().firestore()

  await assertSucceeds(getDoc(doc(admin, ...index)))
  const batch = writeBatch(admin)
  batch.set(doc(admin, ...index), { companies: [{ firmId: 'company', slug: 'firma' }] })
  batch.set(doc(admin, ...index, 'companies', 'company'), { tabs: [] })
  await assertSucceeds(batch.commit())
  await assertSucceeds(getDocs(collection(admin, ...index, 'companies')))
  await assertSucceeds(updateDoc(doc(admin, ...index, 'companies', 'company'), { tabs: [{ id: 'tab', entries: [] }] }))

  await assertFails(getDoc(doc(client, ...index)))
  await assertFails(getDoc(doc(client, ...index, 'companies', 'company')))
  await assertFails(getDocs(collection(client, ...index, 'companies')))
  await assertFails(updateDoc(doc(client, ...index, 'companies', 'company'), { tabs: [] }))
  await assertFails(getDoc(doc(anonymous, ...index)))
})

test('tylko administrator panelu może odczytywać statystyki, także po wyłączeniu dostępu przez PIN', async () => {
  const oldUid = 'stats-pin-user'
  const oldSession = ['stats_sessions', oldUid]
  const counter = ['contact_form_stats', 'total']
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await setDoc(doc(db, ...oldSession), { uid: oldUid, unlockUntil: new Date(Date.now() + 60_000) })
    await setDoc(doc(db, ...counter), { totalCount: 19 })
  })

  const publicDb = environment.unauthenticatedContext().firestore()
  const event = { type: 'page_visit', path: '/kontakt/', timestamp: new Date() }
  await assertSucceeds(setDoc(doc(publicDb, 'analytics_events', 'new-visit'), event))

  const admin = environment.authenticatedContext(panelAdminUid, panelAdmin).firestore()
  await assertSucceeds(getDocs(collection(admin, 'analytics_events')))
  await assertSucceeds(getDoc(doc(admin, ...counter)))
  await assertFails(setDoc(doc(admin, ...counter), { totalCount: 20 }))

  const oldPin = environment.authenticatedContext(oldUid, {
    firebase: { sign_in_provider: 'anonymous', identities: {} },
  }).firestore()
  const denied = [
    publicDb,
    oldPin,
    environment.authenticatedContext(master.uid, { ...panelAdmin, email: master.email }).firestore(),
    environment.authenticatedContext(previousFirmaAdminUid, panelAdmin).firestore(),
    environment.authenticatedContext(panelAdminUid, { ...panelAdmin, email_verified: false }).firestore(),
    environment.authenticatedContext(panelAdminUid, { ...panelAdmin, firebase: { sign_in_provider: 'google.com', identities: {} } }).firestore(),
  ]
  for (const db of denied) {
    await assertFails(getDocs(collection(db, 'analytics_events')))
    await assertFails(getDoc(doc(db, ...counter)))
  }
  await assertFails(getDoc(doc(oldPin, ...oldSession)))
})

function cookieDecision(consentId = 'choice-1') {
  return {
    consent_id: consentId,
    anonymous_user_id: 'anon-test',
    created_at: '2026-10-09T12:00:00.000Z',
    updated_at: '2026-10-09T12:00:00.000Z',
    expires_at: '2027-10-09T12:00:00.000Z',
    policy_version: '1.4',
    essential: true,
    analytics: true,
    marketing: false,
    external_media: false,
    action: 'save_preferences',
    analytics_storage: 'granted',
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied'
  }
}

test('dowód zgody jest prywatny i nie może zostać nadpisany ani usunięty przez klienta', async () => {
  const db = environment.unauthenticatedContext().database()
  const record = ref(db, 'cookie_consents/anon-test/choice-1')
  await assertSucceeds(set(record, cookieDecision()))
  await assertFails(get(record))
  await assertFails(set(record, { ...cookieDecision(), analytics: false }))
  await assertFails(set(record, null))
  await assertSucceeds(set(ref(db, 'cookie_consents/anon-test/choice-2'), cookieDecision('choice-2')))
})

test('rejestr dowodów odrzuca nadmiarowe dane i błędne identyfikatory', async () => {
  const db = environment.unauthenticatedContext().database()
  const record = ref(db, 'cookie_consents/anon-test/choice-1')
  await assertFails(set(record, { ...cookieDecision(), ip: '203.0.113.1' }))
  await assertFails(set(record, { ...cookieDecision(), anonymous_user_id: 'other-user' }))
  await assertFails(set(record, { ...cookieDecision(), expires_at: { ip: '203.0.113.1' } }))
})

test('właściciel zatwierdzonego urządzenia może utworzyć raport inwentaryzacji', async () => {
  const db = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  await assertSucceeds(setDoc(doc(db, 'inventoryReports', deviceId), inventoryMetadata()))
})

test('inne konto nie może odczytać ani podmienić raportu klienta', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'inventoryReports', deviceId), inventoryMetadata())
  })
  const db = environment.authenticatedContext(stranger.uid, { email: stranger.email }).firestore()
  await assertFails(getDoc(doc(db, 'inventoryReports', deviceId)))
  await assertFails(setDoc(doc(db, 'inventoryReports', deviceId), inventoryMetadata(stranger.uid)))
})

test('Master może odczytać raport klienta', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'inventoryReports', deviceId), inventoryMetadata())
  })
  const db = environment.authenticatedContext(master.uid, { email: master.email }).firestore()
  await assertSucceeds(getDoc(doc(db, 'inventoryReports', deviceId)))
})

test('stara kolekcja opinii nie jest dostępna ani zapisywalna z klienta', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'reviews', 'legacy-review'), {
      name: 'Klient',
      email: 'client@example.com',
      comment: 'Historyczna opinia',
      rating: 5,
      approved: true
    })
  })

  const publicDb = environment.unauthenticatedContext().firestore()
  const masterDb = environment.authenticatedContext(master.uid, { email: master.email }).firestore()
  await assertFails(getDoc(doc(publicDb, 'reviews', 'legacy-review')))
  await assertFails(getDoc(doc(masterDb, 'reviews', 'legacy-review')))
  await assertFails(setDoc(doc(publicDb, 'reviews', 'new-review'), {
    name: 'Spam',
    email: 'spam@example.com',
    comment: 'Nie powinno się zapisać',
    rating: 5,
    approved: false
  }))
})

test('właściciel może zapisać poprawne sekcje raportu w jednej operacji', async () => {
  const db = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  const batch = writeBatch(db)
  batch.set(doc(db, 'inventoryReports', deviceId), inventoryMetadata())
  batch.set(doc(db, 'inventoryReports', deviceId, 'sections', 'hardware'), {
    ownerUid: owner.uid,
    deviceId,
    capturedAt: 1_700_000_000_000,
    kind: 'hardware',
    chunkIndex: 0,
    chunkCount: 1,
    data: { ramSlots: [], disks: [] }
  })
  await assertSucceeds(batch.commit())
})

test('reguły odrzucają nieprawidłowy typ sekcji inwentaryzacji', async () => {
  const db = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  await setDoc(doc(db, 'inventoryReports', deviceId), inventoryMetadata())
  await assertFails(setDoc(doc(db, 'inventoryReports', deviceId, 'sections', 'hardware'), {
    ownerUid: owner.uid,
    deviceId,
    capturedAt: 1_700_000_000_000,
    kind: 'secrets',
    chunkIndex: 0,
    chunkCount: 1,
    data: {}
  }))
})

test('właściciel zapisuje obecność i telemetrię, a obce konto nie', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).database()
  const strangerDb = environment.authenticatedContext(stranger.uid, { email: stranger.email }).database()
  const presencePath = `presence/${owner.uid}/${deviceId}`
  const telemetryPath = `telemetry/${owner.uid}/${deviceId}/latest`

  await assertSucceeds(set(ref(ownerDb, presencePath), { role: 'slave', online: true, lastSeenAt: Date.now() }))
  await assertSucceeds(set(ref(ownerDb, telemetryPath), { capturedAt: Date.now(), cpuUsagePercent: 20 }))
  await assertFails(set(ref(strangerDb, presencePath), { role: 'slave', online: true, lastSeenAt: Date.now() }))
  await assertFails(set(ref(strangerDb, telemetryPath), { capturedAt: Date.now() }))
})

test('wątki wiadomości są prywatne, a zakończone pozostają tylko do odczytu', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).database()
  const strangerDb = environment.authenticatedContext(stranger.uid, { email: stranger.email }).database()
  const masterDb = environment.authenticatedContext(master.uid, { email: master.email }).database()
  const threadId = 'thread-1'
  const messageId = 'message-1'
  const now = Date.now()
  const metaPath = `ownerMessageThreads/${owner.uid}/${threadId}/meta`
  const messagePath = `ownerMessageThreads/${owner.uid}/${threadId}/messages/${messageId}`
  const meta = {
    id: threadId,
    ownerUid: owner.uid,
    ownerEmail: owner.email,
    title: 'Problem z drukarką',
    status: 'open',
    createdAt: now,
    updatedAt: now,
    createdByRole: 'slave',
    createdByEmail: owner.email
  }

  await assertSucceeds(set(ref(ownerDb, metaPath), meta))
  await assertSucceeds(set(ref(ownerDb, messagePath), {
    id: messageId,
    threadId,
    ownerUid: owner.uid,
    ownerEmail: owner.email,
    senderRole: 'slave',
    senderEmail: owner.email,
    body: 'Proszę o kontakt.',
    createdAt: now
  }))
  await assertFails(get(ref(strangerDb, `ownerMessageThreads/${owner.uid}`)))
  await assertSucceeds(get(ref(masterDb, `ownerMessageThreads/${owner.uid}`)))

  const closedMeta = {
    ...meta,
    status: 'closed',
    updatedAt: now + 100,
    closedAt: now + 100,
    closedByRole: 'master',
    closedByEmail: master.email
  }
  await assertSucceeds(set(ref(masterDb, metaPath), closedMeta))
  await assertFails(set(ref(ownerDb, metaPath), meta))
  await assertFails(set(ref(ownerDb, `ownerMessageThreads/${owner.uid}/${threadId}/messages/message-2`), {
    id: 'message-2',
    threadId,
    ownerUid: owner.uid,
    ownerEmail: owner.email,
    senderRole: 'slave',
    senderEmail: owner.email,
    body: 'Nie powinno się zapisać.',
    createdAt: now + 200
  }))

  const masterThreadId = 'thread-from-master'
  const masterMetaPath = `ownerMessageThreads/${owner.uid}/${masterThreadId}/meta`
  const masterMeta = {
    id: masterThreadId,
    ownerUid: owner.uid,
    ownerEmail: owner.email,
    title: 'Wiadomość od administratora',
    status: 'open',
    createdAt: now + 300,
    updatedAt: now + 300,
    createdByRole: 'master',
    createdByEmail: master.email
  }
  await assertSucceeds(set(ref(masterDb, masterMetaPath), masterMeta))
  await assertFails(set(ref(strangerDb, masterMetaPath), { ...masterMeta, createdByEmail: stranger.email }))
  await assertSucceeds(set(ref(ownerDb, masterMetaPath), {
    ...masterMeta,
    status: 'closed',
    updatedAt: now + 400,
    closedAt: now + 400,
    closedByRole: 'slave',
    closedByEmail: owner.email
  }))
})

test('snapshot opinii Google jest publiczny do odczytu i zablokowany do zapisu', async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await set(ref(context.database(), 'publicGoogleReviews'), {
      source: 'google_business_profile',
      averageRating: 5,
      totalReviewCount: 1,
      reviews: [{ id: 'review-1', authorName: 'Klient', rating: 5 }],
      fetchedAt: '2026-10-07T10:00:00.000Z'
    })
  })

  const publicDb = environment.unauthenticatedContext().database()
  await assertSucceeds(get(ref(publicDb, 'publicGoogleReviews')))
  await assertFails(set(ref(publicDb, 'publicGoogleReviews'), {
    source: 'spam',
    reviews: []
  }))
})

test('stan wątku może aktualizować wyłącznie właściwy uczestnik rozmowy', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).database()
  const strangerDb = environment.authenticatedContext(stranger.uid, { email: stranger.email }).database()
  const masterDb = environment.authenticatedContext(master.uid, { email: master.email }).database()
  const slaveState = {
    role: 'slave',
    email: owner.email,
    typing: true,
    lastDeliveredAt: 1_700_000_000_000,
    lastReadAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_100
  }
  const masterState = {
    ...slaveState,
    role: 'master',
    email: master.email,
    typing: false
  }
  const threadId = 'thread-state'

  await environment.withSecurityRulesDisabled(async (context) => {
    await set(ref(context.database(), `ownerMessageThreads/${owner.uid}/${threadId}/meta`), {
      id: threadId,
      ownerUid: owner.uid,
      ownerEmail: owner.email,
      title: 'Test stanu',
      status: 'open',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      createdByRole: 'slave',
      createdByEmail: owner.email
    })
  })

  const statePath = `ownerMessageThreads/${owner.uid}/${threadId}/states`
  await assertSucceeds(set(ref(ownerDb, `${statePath}/slave`), slaveState))
  await assertFails(set(ref(ownerDb, `${statePath}/slave`), { ...slaveState, lastReadAt: 1 }))
  await assertFails(set(ref(ownerDb, `${statePath}/master`), masterState))
  await assertSucceeds(set(ref(masterDb, `${statePath}/master`), masterState))
  await assertFails(set(ref(strangerDb, `${statePath}/slave`), { ...slaveState, email: stranger.email }))
  await assertSucceeds(get(ref(masterDb, statePath)))
  await assertFails(get(ref(strangerDb, statePath)))
})

test('właściciel zapisuje dzienny agregat obciążenia, Master go odczytuje, a obce konto nie', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  const masterDb = environment.authenticatedContext(master.uid, { email: master.email }).firestore()
  const strangerDb = environment.authenticatedContext(stranger.uid, { email: stranger.email }).firestore()
  const rollupId = `${deviceId}_2026-09-26`
  const payload = {
    ownerUid: owner.uid,
    deviceId,
    dayKey: '2026-09-26',
    observedSeconds: 3600,
    cpuObservedSeconds: 3600,
    cpuOver80Seconds: 1200,
    gpuObservedSeconds: 3600,
    gpuOver80Seconds: 900,
    ramObservedSeconds: 3600,
    ramOver80Seconds: 1800,
    diskObservedSeconds: 3600,
    diskOver80Seconds: 0,
    anyOver80Seconds: 2100,
    restartCount: 0,
    sampleCount: 2,
    updatedAt: 1_700_000_000_000
  }
  await assertSucceeds(setDoc(doc(ownerDb, 'usageDaily', rollupId), payload))
  await assertSucceeds(updateDoc(doc(ownerDb, 'usageDaily', rollupId), {
    observedSeconds: 4200,
    cpuObservedSeconds: 4200,
    cpuOver80Seconds: 1800,
    gpuObservedSeconds: 4200,
    gpuOver80Seconds: 900,
    ramObservedSeconds: 4200,
    ramOver80Seconds: 2400,
    diskObservedSeconds: 4200,
    diskOver80Seconds: 0,
    anyOver80Seconds: 2700,
    restartCount: 1,
    sampleCount: 3,
    updatedAt: 1_700_000_000_600
  }))
  await assertSucceeds(getDoc(doc(masterDb, 'usageDaily', rollupId)))
  await assertFails(getDoc(doc(strangerDb, 'usageDaily', rollupId)))
})

test('tylko Master może zmienić kanał aktualizacji urządzenia', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  const masterDb = environment.authenticatedContext(master.uid, { email: master.email }).firestore()
  await assertFails(updateDoc(doc(ownerDb, 'devices', deviceId), {
    updateChannel: 'test',
    updatedAt: Date.now()
  }))
  await assertSucceeds(updateDoc(doc(masterDb, 'devices', deviceId), {
    updateChannel: 'beta',
    updatedAt: Date.now()
  }))
})

test('klient może raportować stan DWService, ale nie może zmienić przypisanego kodu', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  const masterDb = environment.authenticatedContext(master.uid, { email: master.email }).firestore()
  const configurationId = 'config-12345678'
  await assertSucceeds(updateDoc(doc(masterDb, 'devices', deviceId), {
    dwservice: {
      installationCode: '123-456-789',
      configurationId,
      status: 'pending',
      requestedAt: 1_700_000_000_000,
      requestedBy: master.email,
      updatedAt: 1_700_000_000_000,
      error: null
    },
    updatedAt: 1_700_000_000_000
  }))
  await assertSucceeds(updateDoc(doc(ownerDb, 'devices', deviceId), {
    'dwservice.status': 'ready',
    'dwservice.configurationId': configurationId,
    'dwservice.appliedCodeHash': 'hash',
    'dwservice.error': null,
    'dwservice.updatedAt': 1_700_000_000_500,
    updatedAt: 1_700_000_000_500
  }))
  await assertFails(updateDoc(doc(ownerDb, 'devices', deviceId), {
    'dwservice.installationCode': '999-999-999',
    updatedAt: 1_700_000_000_600
  }))
})

test('nowy klient może wybrać tylko domyślny kanał stable', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  await assertSucceeds(setDoc(doc(ownerDb, 'devices', 'CLIENT-PC-STABLE'), {
    ownerUid: owner.uid,
    ownerEmail: owner.email,
    approvalStatus: 'pending',
    updateChannel: 'stable'
  }))
  await assertFails(setDoc(doc(ownerDb, 'devices', 'CLIENT-PC-TEST'), {
    ownerUid: owner.uid,
    ownerEmail: owner.email,
    approvalStatus: 'pending',
    updateChannel: 'test'
  }))
})

test('nowy klient może wysłać prośbę o akceptację przed zapisaniem zgód', async () => {
  const db = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  await assertSucceeds(setDoc(doc(db, 'devices', 'CLIENT-PC-PENDING'), {
    deviceId: 'CLIENT-PC-PENDING',
    machineId: 'machine-pending',
    hostname: 'CLIENT-PC',
    platform: 'win32',
    arch: 'x64',
    appVersion: '0.1.6',
    ownerUid: owner.uid,
    ownerEmail: owner.email,
    approvalStatus: 'pending',
    updateChannel: 'stable',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    lastSeenAt: 1_700_000_000_000,
    consent: null,
    deviceAlias: 'CLIENT-PC',
    aliasCustomizedAt: null,
    companyName: 'Firma Testowa',
    contactName: 'Jan Kowalski',
    installationLocation: '',
    updateRequest: null,
    lastHandledUpdateRequestId: null,
    lastUpdateResult: null
  }))
})

test('klient może zapisać dane rejestracyjne swojego profilu', async () => {
  const ownerDb = environment.authenticatedContext(owner.uid, { email: owner.email }).firestore()
  await assertSucceeds(setDoc(doc(ownerDb, 'clients', owner.uid), {
    uid: owner.uid,
    email: owner.email,
    displayName: 'Jan Kowalski',
    photoURL: null,
    role: 'slave',
    companyName: 'Firma Testowa',
    installationLocation: 'Biuro Poznań',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    lastLoginAt: 1_700_000_000_000
  }))
})
