# Rilascio di Kaizen Android

**Stato della PR #5** · Preparazione offline. Nessuna pubblicazione, migrazione o attivazione automatica. L’APK definitivo richiede ancora firma permanente e configurazione dei servizi. Il pacchetto di prova può restare installato, ma non trasferisce account, autorizzazioni o token.

## Per Nicolò

Dopo il rilascio, installa **Kaizen** dal canale privato verificato e accedi con l’account abituale. Lascia terminare la prima sincronizzazione. Se vuoi le notifiche, abilita **Avvisi Android**, concedi il permesso e scegli **Promemoria attivi** e **Push Android** nella campanella. Controlla la fascia di silenzio. Sul computer, abilita una volta **Condividi regole con Android** per modificare gli anticipi dal calendario. Per disattivare gli invii spegni Push Android online prima di uscire. La modalità locale torna disponibile.

## Cosa autorizzare

1. **Custodia della firma**. Indicare un archivio cifrato durevole sotto il controllo del proprietario. L’operatore autorizzato genera lì la chiave una sola volta e ne verifica la copia di recupero. La macchina di compilazione temporanea non è un archivio.
2. **Firebase**. Il percorso più breve consiste nel dedicare definitivamente il progetto Spark esistente a Kaizen. Autorizzare prima il pensionamento del laboratorio come descritto sotto. In [Impostazioni progetto](https://console.firebase.google.com/project/kaizen-sync-demo/settings/general) scegliere **Aggiungi app → Android**, inserire `it.kaizen.android` e scaricare la nuova configurazione client. Conservare il file nell’area privata di rilascio. La registrazione con il vecchio nome non è convertibile.
3. **Segreto del mittente**. L’amministratore può riutilizzare il ruolo esistente con il solo permesso `cloudmessaging.messages.create` e assegnarlo alla nuova identità `kaizen-fcm-prod`. Se le policy consentono la generazione, salvare direttamente il JSON della nuova identità in [Edge Functions → Secrets del progetto Kaizen](https://supabase.com/dashboard/project/pflxqxkevdgflcvlebgy/functions/secrets) come `KAIZEN_FCM_SENDER`. È l’unico inserimento del segreto. Nessun passaggio in chat, Git, Vercel, log o APK. Se le chiavi sono vietate fermarsi senza cambiare la policy.
4. **Rilascio**. Richiedere approvazione esplicita per backup, modifiche additive su Supabase, deploy della funzione, merge, pubblicazione Vercel, distribuzione privata e attivazione finale del job. Il merge può avviare subito Vercel.

### Confine fra prova e produzione

Il permesso d’invio FCM è a livello di progetto. Prima di riusarlo, verificare cron test inattivo, disabilitare l’identità test, revocarne le chiavi e il ruolo, ritirare il segreto dal deposito di test senza leggerlo e disabilitare la funzione di prova. Verificare che non rimangano altri mittenti di collaudo abilitati. Attendere la scadenza degli access token precedenti prima di distribuire la nuova app. Nessun token dispositivo viene importato. Il progetto può mantenere ID e numero mittente pubblici. Usare i valori Android del **nuovo** client, inclusi App ID e chiave pubblica pertinente. Verificare eventuali restrizioni Android con il certificato definitivo senza allargarle.

Se il laboratorio deve rimanere attivo o non si possono ritirare i suoi accessi, serve un progetto Firebase Spark distinto, con FCM HTTP v1 e identità dedicata. Non creare un altro progetto senza autorizzazione. Nessuna Cloud Function Google, fatturazione o servizio aggiuntivo richiesto per il percorso con riuso.

## Procedura per l’operatore

### 1 · Preparare e firmare fuori dalla build web

Usare la revisione approvata, JDK 21, Gradle 8.11.1, Android SDK e Build Tools 35, Python 3.10+. Il profilo versionato è in [release.json](../android/release.json). Sul nodo di build senza segreti eseguire

```sh
npm ci
node --test tests/android-release.test.js tests/android-reminders.test.js tests/fcm-worker.test.js
android/build.sh --release
```

Con cache già popolata si può anteporre `GRADLE_OFFLINE=1`. Verificare due compilazioni, l’hash SHA-256 dell’APK senza firma, il commit e la provenienza delle dipendenze. Trasferire solo l’artefatto e gli script revisionati alla postazione di firma. Approvare l’hash tramite canale indipendente.

Sul sistema di firma isolato, montare l’archivio cifrato esterno al checkout, cartella 0700, file 0600. Impostare `SIGNING_STORE` sul percorso di un nuovo file PKCS12. Una sola volta eseguire `android/sign-release.sh init`. Il prompt nascosto genera una chiave RSA 4096 con validità di 40 anni. Salvare la password separatamente, la copia cifrata offline e l’impronta pubblica SHA-256 in un registro protetto. Verificare l’impronta del certificato dalla copia ripristinata prima di distribuire. Concedere accesso solo durante la firma approvata, mai a PR, Gradle, npm o Vercel.

Per ogni firma caricare dal registro `KAIZEN_SIGNER_SHA256` e `APPROVED_APK_SHA256` in esadecimale minuscolo e avviare

```sh
android/sign-release.sh /percorso/approvato/Kaizen-unsigned.apk
```

Inserire la password al prompt oppure iniettarla dal deposito protetto con mascheramento. Verificare la firma v3, il firmatario unico e il digest stampato. Conservare APK e hash in privato. Nessuna firma di debug o del laboratorio. Cambi nativi richiedono incremento di `versionCode`, stessa identità e nuova installazione come aggiornamento. Android 9+ con WebView aggiornata, Web Locks e Google Play Services per FCM.

### 2 · Assemblare i file di rilascio

Dopo aver verificato il ritiro del laboratorio, eseguire in un’area privata con il file client esterno al repository

```sh
python3 scripts/prepare-android-release.py /privato/kaizen-rc \
  --project kaizen-sync-demo --lab-retired --client /privato/google-services.json
```

Per un progetto dedicato sostituire l’ID e omettere `--lab-retired`. Il comando rifiuta cartelle esistenti, client di prova e file server. Produce solo tre script SQL e la funzione privata `supabase/functions/kaizen-fcm`. Il segreto del mittente viene letto solo a runtime. Usare esclusivamente gli script generati. I sorgenti in `supabase/optional/fcm` puntano al laboratorio.

### 3 · Backup e modifiche additive, solo dopo approvazione

- Attendere coda sync vuota. Eseguire **Account e backup → Esporta backup Kaizen**. Il responsabile del DB salva anche una copia cifrata coerente di schema, RLS, funzioni e dati, incluse versioni, storico e tombstone, e una copia separata degli oggetti privati di `archive-attachments`. Un dump SQL non contiene i file. Salvare hash, conteggi per raccolta e massime versioni allo stesso snapshot. Verificare integrità e ripristinabilità in ambiente controllato dal proprietario senza accesso ai servizi esterni. Non caricare copie in chat o nel laboratorio. Se il controllo fallisce fermarsi.
- Confermare progetto `pflxqxkevdgflcvlebgy`, disponibilità di `auth.sessions`, RLS esistenti e assenza di collisioni con schema, RPC, funzione Edge e nome del job. Abilitare solo se assenti le estensioni Supabase Cron (`pg_cron`) e `pg_net`. Non modificare i permessi degli oggetti esistenti. La coda HTTP deve essere privata.
- Applicare una volta `setup.sql` in transazione. Crea lo schema privato `kaizen_fcm`, le sole tabelle `preferences` e `devices`, due funzioni interne e sei RPC. Nessun trigger o scrittura su `kaizen_records`, cronologia, storage, Journal, delega Doc o DeepSeek. Nessun job ancora attivo. RLS abilitata senza accesso diretto ai client. Controllare due tabelle con `relrowsecurity=true`, zero registrazioni, nessun privilegio di schema per `anon` e `authenticated`, nessuna nuova policy su dati esistenti.
- Le RPC `rules/register/revoke` richiedono sessione autenticata e proprietà. Solo `exchange/confirm/finish` accettano il ruolo anonimo con ticket o ricevuta casuale monouso di 50 secondi. La revoca è logica e azzera token e tentativi. Non ci sono vincoli che impediscono la rimozione di un account Auth. Metadati inattivi e preferenze restano nello schema privato e vanno inclusi nella gestione della conservazione.
- Distribuire la sola funzione `kaizen-fcm` dalla cartella privata al progetto verificato, con verifica JWT del gateway disattivata **solo per questa funzione**. `/config` controlla origine esatta e Bearer tramite Auth. `/send` è riservato ai ticket emessi dal DB e ricontrolla la scadenza dopo OAuth. Nessuna chiave service role nel client o nel codice del worker. Verificare 401 senza sessione su config dall’origine prevista, 403 con ticket malformato, nessun invio. Se manca il secret non attivare il job.

### 4 · Pubblicare e attivare per ultimi

- Confermare il dominio stabile `https://kaizen-v1-one.vercel.app` senza redirect o barriera SSO sulla pagina di produzione. Conservare la protezione delle preview. Impostare **solo in Production** `KAIZEN_NATIVE_PUSH=1` con URL e chiave pubblicabile Supabase già configurati. Verificare in build `python3 android/verify-release.py web dist`. Registrare il deployment precedente. Solo dopo l’approvazione effettuare merge della PR #5 e pubblicare su Vercel.
- Verificare `/kaizen-android.html` con stato 200, meta di versione 1, CSP e no-store. La pagina usa gli stessi asset React del desktop. Le revisioni web autorizzate si applicano alla successiva apertura online, senza aggiornare il binario. La shell accetta solo quell’origine e percorso per il canale nativo. In assenza di rete l’avvio della UI ospitata non è garantito.
- Applicare `enable.sql` una volta dopo tutti i controlli. Verificare un solo job attivo `kaizen-fcm-prod-minute` con comando `select kaizen_fcm.tick()`. Verificare il primo esito da Cron senza contenuti o token. Poi distribuire solo l’APK firmato e il relativo hash in privato. Nessun invio senza registrazione esplicita. Il primo recapito di produzione richiede una conferma distinta.
- **Sospensione**. Eseguire `pause.sql` come proprietario e verificare `active=false`. Disabilitare il mittente se necessario. Un messaggio già affidato a Google non è ritirabile, TTL 90 secondi. In caso di regressione ripristinare il deployment Vercel precedente compatibile, oppure sospendere la distribuzione se manca la pagina Android. Per correggere il binario firmare una versione superiore. Lasciare inattivi schema e funzioni. Nessun ripristino distruttivo dei dati, nessuna riscrittura delle versioni.

## Limiti e controlli

Cron esegue al massimo 44.640 controlli in 31 giorni. Nessuna chiamata Edge dal job senza scadenze. Massimo 8 richieste per minuto complessive, inclusi ritentativi, fino a 357.120 al mese. Il limite Free di riferimento è 500.000 invocazioni Edge mensili, condivise con configurazione, altre funzioni e progetti dell’organizzazione. Verificare il piano effettivo, spazio database (500 MB per progetto Free), traffico e crescita dei log cron prima dell’attivazione. Sospendere prima di esaurire le quote senza upgrade automatico. FCM non addebita i messaggi. La finestra di recupero è di 10 minuti. Rete, arresto forzato, ColorOS e variazioni di fuso possono ritardare o impedire il recapito. Riaprire dopo cambio di fuso o rotazione token.

**Evidenza**. Con il pacchetto di prova, l’evento spostato ha prodotto un solo invio al nuovo orario delle 17:14 confermato sull’OPPO. Nessun invio alle 17:12. La prova era limitata a due minuti di esecuzione. Per la release sono stati verificati offline build APK, firma usa e getta, pagina di accesso con ponte simulato, separazione preview, controlli statici e assemblaggio con fixture. La nuova migrazione non è stata eseguita. Nessuna attestazione di funzionamento in produzione.

[Android e firma](https://developer.android.com/studio/publish/app-signing) · [Registrazione Firebase](https://firebase.google.com/docs/android/setup) · [Ruoli FCM](https://firebase.google.com/docs/projects/iam/permissions) · [Prezzi Firebase](https://firebase.google.com/pricing) · [Quote Supabase](https://supabase.com/pricing) · [Cron](https://supabase.com/docs/guides/cron) · [Ripristino Vercel](https://vercel.com/docs/instant-rollback)
