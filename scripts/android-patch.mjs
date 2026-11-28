// Complète le projet Android généré par `tauri android init` (src-tauri/gen/android) :
// - permissions (musique du téléphone, service de lecture, notification) ;
// - activité principale : demande des permissions, bouton retour qui revient à la page
//   précédente (et, à la racine, met l'appli en arrière-plan sans couper la musique),
//   pont JavaScript vers la notification de lecture ;
// - service de lecture : notification et écran verrouillé avec précédent / lecture-pause /
//   suivant (session média Android, aussi pilotable par un casque Bluetooth) ;
// - icône adaptative propre (image entière dans la zone visible) et icône de notification ;
// - écran gardé allumé pendant la lecture des paroles ;
// - dimensions réelles des barres système, de l'encoche et de la charnière (pliables)
//   transmises à la page (--sa-top…), orientation : portrait sur les téléphones et les
//   écrans extérieurs des pliables, libre sur tablettes et pliables ouverts ;
// - « Ouvrir avec Music Player » pour les fichiers audio, et bibliothèque tenue à jour toute
//   seule quand la musique du téléphone change (téléchargement, copie, suppression) ;
// - mises à jour : vérification en arrière-plan (même appli fermée) avec notification
//   « Mettre à jour », téléchargement par le service de téléchargement d'Android ;
// - mise à jour depuis l'appli : téléchargement de l'APK de la dernière version GitHub puis
//   ouverture de l'installateur d'Android (installation par-dessus, même signature) ;
// - personnalisation : icône de l'écran d'accueil au choix (une « activity-alias » par
//   icône dessinée, une seule active), raccourci épinglé avec une photo de l'utilisateur,
//   mode sombre du téléphone transmis à la page (window.AndroidLook) ;
// - lecteur plein écran sur l'écran verrouillé (option, LockPlayer.kt) ;
// - téléchargement sur téléphone : Python (Chaquopy) et notre module mp_ytdlp.py, appelés
//   depuis Rust par JNI (YtDlpBridge, fetch/android.rs) ; yt-dlp lui-même est téléchargé et mis
//   à jour par l'appli (fetch/ytdlp_zip.rs).
// Lancé par la CI après `tauri android init` et `tauri icon`, avant `tauri android build`.

import fs from "node:fs";
import path from "node:path";

const root = path.resolve("src-tauri/gen/android/app/src/main");
if (!fs.existsSync(root)) {
  console.error("Projet Android introuvable : lance d'abord `npx tauri android init`.");
  process.exit(1);
}

function find(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = find(full, name);
      if (hit) return hit;
    } else if (entry.name === name) return full;
  }
  return null;
}

const activityPath = find(path.join(root, "java"), "MainActivity.kt");
if (!activityPath) {
  console.error("MainActivity.kt introuvable.");
  process.exit(1);
}
const generated = fs.readFileSync(activityPath, "utf8");
const pkg = generated.match(/^package\s+([\w.]+)/m)[1];
const edgeToEdge = generated.includes("enableEdgeToEdge");
const kotlinDir = path.dirname(activityPath);

// 1. Manifeste
const manifestPath = path.join(root, "AndroidManifest.xml");
let manifest = fs.readFileSync(manifestPath, "utf8");
const permissions = [
  '<uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />',
  '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
  // Suppression des doublons sur Android 9 et avant (ensuite : accord du système, MediaStore).
  '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />',
  // Partage en cours écran éteint ou appli en arrière-plan (TransferService).
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />',
  // Notifications instantanées (option) : messages des proches appli fermée (ProchesService).
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  // Lecteur sur l'écran verrouillé (option) : notification plein écran, seul moyen permis
  // d'ouvrir l'activité depuis l'arrière-plan quand l'écran s'éteint.
  '<uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />',
  '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
  '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
  // Partage à proximité : sans ce verrou, la plupart des téléphones ignorent les annonces
  // mDNS des appareils voisins (nearby.rs).
  '<uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />',
];
for (const p of permissions) {
  const name = p.match(/android:name="([^"]+)"/)[1];
  if (!manifest.includes(`"${name}"`)) manifest = manifest.replace(/<application/, `${p}\n    <application`);
}
// Android 10 (Huawei Y8p) : accès classique aux fichiers par leur chemin.
if (!manifest.includes("requestLegacyExternalStorage")) {
  manifest = manifest.replace(/<application/, '<application android:requestLegacyExternalStorage="true"');
}
if (!manifest.includes(".MediaService")) {
  manifest = manifest.replace(
    /<\/application>/,
    `    <service android:name="${pkg}.MediaService" android:exported="false" android:foregroundServiceType="mediaPlayback" />\n    </application>`,
  );
}
if (!manifest.includes(".LockPlayerActivity")) {
  // Tâche à part (taskAffinity vide), hors des applis récentes : au déverrouillage, on revient
  // à ce qui était à l'écran, pas forcément à Music Player.
  manifest = manifest.replace(
    /<\/application>/,
    `    <activity android:name="${pkg}.LockPlayerActivity" android:exported="false" android:showWhenLocked="true" android:turnScreenOn="false" android:excludeFromRecents="true" android:taskAffinity="" android:launchMode="singleTask" android:screenOrientation="portrait" android:theme="@android:style/Theme.Material.NoActionBar" />
    </application>`,
  );
}
if (!manifest.includes(".ProchesService")) {
  manifest = manifest.replace(
    /<\/application>/,
    `    <service android:name="${pkg}.ProchesService" android:exported="false" android:foregroundServiceType="remoteMessaging" />
    </application>`,
  );
}
if (!manifest.includes(".TransferService")) {
  manifest = manifest.replace(
    /<\/application>/,
    `    <service android:name="${pkg}.TransferService" android:exported="false" android:foregroundServiceType="dataSync" />
    </application>`,
  );
}
if (!manifest.includes("audio/*")) {
  // « Ouvrir avec » : fichiers audio venant du gestionnaire de fichiers, des
  // téléchargements, des messageries… (adresse content:// ou file://). Les archives de
  // partage (.mpshare, voir sharing.rs) sont des zip : pas de type MIME propre à elles, donc
  // on y ajoute application/zip et application/octet-stream (le type le plus souvent transmis
  // par les messageries pour une pièce jointe inconnue), filtrées par extension ensuite côté
  // page (App.vue::openFile), qui refuse tout fichier qui n'est ni un son ni une archive.
  const filter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="audio/*" />
                <data android:mimeType="application/ogg" />
                <data android:mimeType="application/x-flac" />
                <data android:mimeType="application/zip" />
                <data android:mimeType="application/json" />
                <data android:mimeType="application/octet-stream" />
            </intent-filter>
        </activity>`;
  manifest = manifest.replace(/<\/activity>/, filter);
}
// Appli de musique du téléphone : proposée quand le système ou une autre appli demande
// « l'appli musique » (bouton du casque, assistant, raccourcis).
if (!manifest.includes("android.intent.category.APP_MUSIC")) {
  manifest = manifest.replace(
    /<\/activity>/,
    `    <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.APP_MUSIC" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
        </activity>`,
  );
}
// Une seule instance de l'appli : un fichier ouvert depuis une autre appli arrive dans
// celle qui tourne déjà (onNewIntent) au lieu d'en lancer une deuxième.
if (!/android:launchMode=/.test(manifest)) {
  manifest = manifest.replace(/<activity\b/, '<activity android:launchMode="singleTask"');
}
if (!manifest.includes(".UpdateFileProvider")) {
  // Fournisseur propre (classe dérivée, nom unique) : aucun conflit possible avec un autre
  // FileProvider déclaré par Tauri ou un greffon.
  manifest = manifest.replace(
    /<\/application>/,
    `    <provider android:name="${pkg}.UpdateFileProvider" android:authorities="\${applicationId}.updates" android:exported="false" android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/update_paths" />
        </provider>
    </application>`,
  );
}
if (!manifest.includes(".ShareFileProvider")) {
  // Fournisseur dédié au partage (export .mpshare) : seul le cache de l'appli est exposé, et
  // ShareBridge n'y partage qu'un fichier préparé par l'appli.
  manifest = manifest.replace(
    /<\/application>/,
    `    <provider android:name="${pkg}.ShareFileProvider" android:authorities="\${applicationId}.shares" android:exported="false" android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/share_paths" />
        </provider>
    </application>`,
  );
}
if (!manifest.includes(".UpdateCheckJob")) {
  // Vérification des mises à jour en arrière-plan, bouton « Mettre à jour » des
  // notifications, et fin de téléchargement (même appli fermée).
  manifest = manifest.replace(
    /<\/application>/,
    `    <service android:name="${pkg}.UpdateCheckJob" android:permission="android.permission.BIND_JOB_SERVICE" android:exported="false" />
        <service android:name="${pkg}.AvisCheckJob" android:permission="android.permission.BIND_JOB_SERVICE" android:exported="false" />
        <service android:name="${pkg}.ProchesCheckJob" android:permission="android.permission.BIND_JOB_SERVICE" android:exported="false" />
        <receiver android:name="${pkg}.UpdateNowReceiver" android:exported="false" />
        <receiver android:name="${pkg}.UpdateDownloadedReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.DOWNLOAD_COMPLETE" />
            </intent-filter>
        </receiver>
    </application>`,
  );
}
// Icônes au choix : l'entrée du lanceur passe de l'activité à des alias (un par icône,
// seul « origine » actif d'office) ; l'appli active celui choisi dans la personnalisation.
const iconVariants = JSON.parse(fs.readFileSync(path.resolve("public/app-icons/variants.json"), "utf8")).map((v) => v.id);
if (!manifest.includes(".Icon_origine")) {
  // Bloc du lanceur de l'activité (avec, selon les versions de Tauri, la catégorie Android TV
  // et des commentaires) : le premier <intent-filter> qui cite LAUNCHER.
  manifest = manifest.replace(/\s*<intent-filter>(?:(?!<\/intent-filter>)[\s\S])*?android\.intent\.category\.LAUNCHER[\s\S]*?<\/intent-filter>/, "");
  const aliases = iconVariants
    .map((id) => {
      const icon = id === "origine" ? "@mipmap/ic_launcher" : `@mipmap/ic_alt_${id}`;
      const round = id === "origine" ? "@mipmap/ic_launcher_round" : `@mipmap/ic_alt_${id}`;
      return `    <activity-alias android:name="${pkg}.Icon_${id}" android:targetActivity="${pkg}.MainActivity" android:enabled="${id === "origine"}" android:exported="true" android:icon="${icon}" android:roundIcon="${round}" android:label="@string/app_name">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity-alias>`;
    })
    .join("\n    ");
  manifest = manifest.replace(/<\/application>/, `${aliases}\n    </application>`);
}
// Garde-fous : le lanceur ne passe que par les alias (sinon deux icônes), et il y en a bien.
const mainActivity = manifest.match(/<activity\s[\s\S]*?<\/activity>/)?.[0] ?? "";
if (mainActivity.includes("category.LAUNCHER") || !/<activity-alias[\s\S]*?category\.LAUNCHER/.test(manifest)) {
  console.error("Lanceur mal configuré : l'activité principale ne doit plus être dans le lanceur, les alias si.");
  process.exit(1);
}
fs.writeFileSync(manifestPath, manifest);

// 2. Activité principale
fs.writeFileSync(
  activityPath,
  `package ${pkg}

import android.Manifest
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.Intent
import android.content.res.Configuration
import android.database.ContentObserver
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
${edgeToEdge ? "import androidx.activity.enableEdgeToEdge\n" : ""}import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : TauriActivity() {
  private var updates: UpdateBridge? = null
  private val main = Handler(Looper.getMainLooper())
  // Partage à proximité : annonces mDNS reçues tant que l'appli est à l'écran.
  private var multicast: WifiManager.MulticastLock? = null

  // Musique du téléphone modifiée (téléchargement, copie, suppression) : la page met la
  // bibliothèque à jour, quelques secondes après la dernière modification.
  private val notifyLibrary = Runnable { MediaCommands.libraryChanged() }
  private val mediaObserver = object : ContentObserver(main) {
    override fun onChange(selfChange: Boolean) {
      main.removeCallbacks(notifyLibrary)
      main.postDelayed(notifyLibrary, 4000)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
${edgeToEdge ? "    enableEdgeToEdge()\n" : ""}    super.onCreate(savedInstanceState)
    applyOrientation()
    // Lecture de la musique du téléphone et notification de lecture (demandées une fois).
    val wanted = mutableListOf(
      if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO
      else Manifest.permission.READ_EXTERNAL_STORAGE,
    )
    if (Build.VERSION.SDK_INT >= 33) wanted.add(Manifest.permission.POST_NOTIFICATIONS)
    // Android 10 et avant : écrire les morceaux reçus dans Musique/Music Player/Reçus.
    if (Build.VERSION.SDK_INT <= 29) wanted.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
    val missing = wanted.filter {
      ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
    }
    if (missing.isNotEmpty()) ActivityCompat.requestPermissions(this, missing.toTypedArray(), 1)
    contentResolver.registerContentObserver(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, mediaObserver)
    handleOpenIntent(intent)
    Updates.schedule(this)
    // Téléchargement sur téléphone : Python (yt-dlp) démarré à la première utilisation.
    YtDlpBridge.init(applicationContext)
    // Notifications instantanées choisies par la personne : le service repart à chaque ouverture.
    if (ProchesWatch.prefs(this).getBoolean("instant", false)) ProchesService.start(this)
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    // Accès à la musique accordé après l'ouverture : la bibliothèque est relue. Un premier
    // scan lancé avant la réponse (ou pendant la boîte de dialogue) restait sinon vide.
    if (requestCode == 1 && grantResults.any { it == PackageManager.PERMISSION_GRANTED }) {
      main.removeCallbacks(notifyLibrary)
      main.postDelayed(notifyLibrary, 500)
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    handleOpenIntent(intent)
  }

  /** « Ouvrir avec Music Player » : fichier transmis à la page, qui le lit tout de suite. */
  private fun handleOpenIntent(intent: Intent?) {
    if (intent?.action != Intent.ACTION_VIEW) return
    val uri = intent.data ?: return
    val type = intent.type
    Thread {
      AudioFiles.resolve(this, uri, type)?.let { MediaCommands.openFile(it) }
    }.start()
  }

  /**
   * Téléphones (et écrans extérieurs des pliables : Z Flip, Z Fold fermé…) : portrait,
   * comme les lecteurs de musique courants. Tablettes et pliables ouverts (plus petit côté
   * d'au moins 600 dp) : rotation libre. Réévalué à chaque pliage ou dépliage.
   */
  private fun applyOrientation() {
    requestedOrientation =
      if (resources.configuration.smallestScreenWidthDp < 600) ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT
      else ActivityInfo.SCREEN_ORIENTATION_FULL_USER
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyOrientation()
    pushSystemDark()
  }

  /** Mode sombre du téléphone, pour le mode « Comme le système » de la personnalisation. */
  private fun pushSystemDark() {
    val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    MediaCommands.webView?.post {
      MediaCommands.webView?.evaluateJavascript("window.__mpSystemDark && window.__mpSystemDark(" + dark + ")", null)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    MediaCommands.webView = webView
    // Barres système, encoche et charnière : dimensions en px CSS transmises à la page,
    // sans consommer les marges (la page dessine sous les barres, edge-to-edge).
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
      )
      // Clavier : la vue web n'est pas redimensionnée (edge-to-edge), la page remonte d'elle-même
      // la zone de saisie au-dessus (--sa-ime).
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val density = resources.displayMetrics.density
      MediaCommands.insets = JSONObject()
        .put("top", (bars.top / density).toDouble())
        .put("bottom", (bars.bottom / density).toDouble())
        .put("ime", (ime.bottom / density).toDouble())
        .put("left", (bars.left / density).toDouble())
        .put("right", (bars.right / density).toDouble())
        .toString()
      view.post {
        webView.evaluateJavascript("window.__mpInsets && window.__mpInsets(" + MediaCommands.insets + ")", null)
      }
      insets
    }
    webView.addJavascriptInterface(MediaBridge(applicationContext), "AndroidMedia")
    updates = UpdateBridge(this).also { webView.addJavascriptInterface(it, "AndroidUpdate") }
    webView.addJavascriptInterface(LookBridge(applicationContext), "AndroidLook")
    webView.addJavascriptInterface(ShareBridge(applicationContext), "AndroidShare")
    webView.addJavascriptInterface(DeleteBridge(this), "AndroidFiles")
    webView.addJavascriptInterface(AvisBridge(applicationContext), "AndroidAvis")
    webView.addJavascriptInterface(ProchesBridge(applicationContext), "AndroidProches")
    webView.addJavascriptInterface(LockScreenBridge(this), "AndroidLockScreen")
    // Retour : page précédente de l'interface ; à la racine, l'appli passe en arrière-plan
    // (comme la touche d'accueil) au lieu de se fermer et de couper la musique.
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
      }
    })
  }

  override fun onResume() {
    super.onResume()
    ProchesWatch.visible = true
    pushSystemDark()
    // Retour des réglages « installer des applis inconnues » : l'installation reprend.
    updates?.resumePending()
    try {
      val lock = multicast ?: (applicationContext.getSystemService(WIFI_SERVICE) as WifiManager)
        .createMulticastLock("music-player-partage")
        .also {
          it.setReferenceCounted(false)
          multicast = it
        }
      lock.acquire()
    } catch (e: Exception) {
      // pas de Wi-Fi : le partage à proximité attendra
    }
  }

  @Deprecated("Accord du système pour supprimer des fichiers (DeleteBridge)")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    @Suppress("DEPRECATION")
    super.onActivityResult(requestCode, resultCode, data)
    if (requestCode == DeleteBridge.REQUEST) DeleteBridge.done(resultCode == RESULT_OK)
  }

  override fun onPause() {
    ProchesWatch.visible = false
    multicast?.let { if (it.isHeld) it.release() }
    super.onPause()
  }

  override fun onDestroy() {
    contentResolver.unregisterContentObserver(mediaObserver)
    main.removeCallbacks(notifyLibrary)
    if (isFinishing) MediaCommands.webView = null
    super.onDestroy()
  }
}
`,
);

// 3. Pont JavaScript et service de lecture
fs.writeFileSync(
  path.join(kotlinDir, "MediaBridge.kt"),
  `package ${pkg}

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject

/** Commandes de la notification, de l'écran verrouillé ou d'un casque vers l'interface. */
object MediaCommands {
  @Volatile var webView: WebView? = null
  /** Dernières marges système connues (JSON, px CSS), relues par la page au démarrage. */
  @Volatile var insets: String = "{}"
  /** Fichier audio à ouvrir, en attente que la page le prenne (takeOpenedFile). */
  @Volatile var openedFile: String? = null

  fun openFile(path: String) {
    openedFile = path
    run("window.__mpOpenFile && window.__mpOpenFile()")
  }

  fun libraryChanged() = run("window.__mpLibraryChanged && window.__mpLibraryChanged()")

  private fun run(script: String) {
    val view = webView ?: return
    view.post { view.evaluateJavascript(script, null) }
  }

  fun send(command: String, arg: Long = 0) {
    val view = webView ?: return
    view.post {
      view.evaluateJavascript("window.__mpMedia && window.__mpMedia('$command', $arg)", null)
    }
  }
}

/** Appelé par la page (window.AndroidMedia) à chaque changement de morceau ou d'état. */
class MediaBridge(private val context: Context) {
  private var coverPath: String? = null
  private var cover: Bitmap? = null

  @JavascriptInterface
  fun update(json: String) {
    val o = JSONObject(json)
    val path = o.optString("cover", "")
    if (path != coverPath) {
      coverPath = path
      cover = if (path.isEmpty()) null else decode(path)
    }
    MediaService.show(
      context,
      NowPlayingInfo(
        title = o.optString("title"),
        artist = o.optString("artist"),
        album = o.optString("album"),
        durationMs = o.optLong("durationMs"),
        positionMs = o.optLong("positionMs"),
        playing = o.optBoolean("playing"),
        cover = cover,
      ),
    )
  }

  @JavascriptInterface
  fun clear() = MediaService.hide()

  /** Marges des barres système, de l'encoche et de la charnière (JSON, px CSS). */
  @JavascriptInterface
  fun insets(): String = MediaCommands.insets

  /** Fichier audio reçu par « Ouvrir avec » (chemin), ou "" ; n'est remis qu'une fois. */
  @JavascriptInterface
  fun takeOpenedFile(): String {
    val path = MediaCommands.openedFile ?: return ""
    MediaCommands.openedFile = null
    return path
  }

  /** Garde l'écran allumé tant que les paroles défilent (vrai), ou rend la veille (faux). */
  @JavascriptInterface
  fun keepScreenOn(on: Boolean) {
    val view = MediaCommands.webView ?: return
    view.post { view.keepScreenOn = on }
  }

  /** Pochette réduite (~512 px) pour la notification et l'écran verrouillé. */
  private fun decode(path: String): Bitmap? =
    try {
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, bounds)
      var sample = 1
      while (bounds.outWidth / (sample * 2) >= 512 && bounds.outHeight / (sample * 2) >= 512) sample *= 2
      BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
    } catch (e: Exception) {
      null
    }
}
`,
);

fs.writeFileSync(
  path.join(kotlinDir, "MediaService.kt"),
  `package ${pkg}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log

data class NowPlayingInfo(
  val title: String,
  val artist: String,
  val album: String,
  val durationMs: Long,
  val positionMs: Long,
  val playing: Boolean,
  val cover: Bitmap?,
)

/**
 * Service de lecture au premier plan : garde l'appli en vie écran éteint et affiche la
 * notification média (écran verrouillé, volet de notifications, montre, casque).
 */
class MediaService : Service() {
  companion object {
    private const val TAG = "MusicPlayerMedia"
    private const val CHANNEL = "playback"
    private const val NOTIFICATION_ID = 7
    private const val ACTION_PREVIOUS = "musicplayer.PREVIOUS"
    private const val ACTION_TOGGLE = "musicplayer.TOGGLE"
    private const val ACTION_NEXT = "musicplayer.NEXT"

    private val main = Handler(Looper.getMainLooper())
    private var instance: MediaService? = null
    private var info: NowPlayingInfo? = null
    /** Moment (horloge depuis le démarrage) où la position du morceau était juste. */
    private var infoAt = 0L
    private val listeners = mutableListOf<() -> Unit>()

    /** Morceau chargé et moment de sa position, ou null (lecteur de l'écran verrouillé). */
    fun current(): Pair<NowPlayingInfo, Long>? = info?.let { it to infoAt }

    fun addListener(listener: () -> Unit) = main.post { listeners.add(listener) }

    fun removeListener(listener: () -> Unit) = main.post { listeners.remove(listener) }

    private fun changed() = listeners.toList().forEach { it() }

    fun show(context: Context, next: NowPlayingInfo) {
      main.post {
        info = next
        infoAt = SystemClock.elapsedRealtime()
        changed()
        val service = instance
        if (service != null) {
          service.render()
        } else {
          try {
            context.startForegroundService(Intent(context, MediaService::class.java))
          } catch (e: Exception) {
            Log.w(TAG, "Service de lecture non démarré", e)
          }
        }
      }
    }

    fun hide() {
      main.post {
        info = null
        changed()
        instance?.shutdown()
      }
    }
  }

  private lateinit var session: MediaSession
  private var wakeLock: PowerManager.WakeLock? = null

  /** Écran éteint : le lecteur de l'écran verrouillé est préparé (s'il est choisi). */
  private val screenOff = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = LockScreen.onScreenOff(context)
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    val channel = NotificationChannel(CHANNEL, "Lecture en cours", NotificationManager.IMPORTANCE_LOW)
    channel.setShowBadge(false)
    channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    getSystemService(NotificationManager::class.java).createNotificationChannel(channel)

    session = MediaSession(this, "MusicPlayer")
    session.setCallback(object : MediaSession.Callback() {
      override fun onPlay() = MediaCommands.send("play")
      override fun onPause() = MediaCommands.send("pause")
      override fun onStop() = MediaCommands.send("pause")
      override fun onSkipToNext() = MediaCommands.send("next")
      override fun onSkipToPrevious() = MediaCommands.send("previous")
      override fun onSeekTo(pos: Long) = MediaCommands.send("seek", pos)
    })
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      session.setSessionActivity(
        PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
      )
    }
    session.isActive = true
    registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF))
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_PREVIOUS -> MediaCommands.send("previous")
      ACTION_TOGGLE -> MediaCommands.send("toggle")
      ACTION_NEXT -> MediaCommands.send("next")
    }
    render()
    return START_NOT_STICKY
  }

  fun render() {
    val current = info ?: run {
      shutdown()
      return
    }
    session.setPlaybackState(
      PlaybackState.Builder()
        .setActions(
          PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or
            PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP,
        )
        .setState(
          if (current.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
          current.positionMs,
          if (current.playing) 1f else 0f,
          SystemClock.elapsedRealtime(),
        )
        .build(),
    )
    val meta = MediaMetadata.Builder()
      .putString(MediaMetadata.METADATA_KEY_TITLE, current.title)
      .putString(MediaMetadata.METADATA_KEY_ARTIST, current.artist)
      .putString(MediaMetadata.METADATA_KEY_ALBUM, current.album)
      .putLong(MediaMetadata.METADATA_KEY_DURATION, current.durationMs)
    current.cover?.let { meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
    session.setMetadata(meta.build())

    val smallIcon = resources.getIdentifier("ic_stat_music", "drawable", packageName)
      .takeIf { it != 0 } ?: android.R.drawable.ic_media_play
    val notification = Notification.Builder(this, CHANNEL)
      .setSmallIcon(smallIcon)
      .setContentTitle(current.title)
      .setContentText(current.artist)
      .setLargeIcon(current.cover)
      .setContentIntent(session.controller.sessionActivity)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(current.playing)
      .setShowWhen(false)
      .setOnlyAlertOnce(true)
      .addAction(action(android.R.drawable.ic_media_previous, "Précédent", ACTION_PREVIOUS, 1))
      .addAction(
        if (current.playing) action(android.R.drawable.ic_media_pause, "Pause", ACTION_TOGGLE, 2)
        else action(android.R.drawable.ic_media_play, "Lecture", ACTION_TOGGLE, 2),
      )
      .addAction(action(android.R.drawable.ic_media_next, "Suivant", ACTION_NEXT, 3))
      .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
      .build()
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (e: Exception) {
      Log.w(TAG, "Premier plan refusé, simple notification", e)
      getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
    }
    holdWakeLock(current.playing)
  }

  private fun action(icon: Int, title: String, name: String, code: Int): Notification.Action {
    val intent = Intent(this, MediaService::class.java).setAction(name)
    val pending = PendingIntent.getService(this, code, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    return Notification.Action.Builder(Icon.createWithResource(this, icon), title, pending).build()
  }

  /** Garde le processeur éveillé pendant la lecture (enchaînement des morceaux écran éteint). */
  private fun holdWakeLock(on: Boolean) {
    val lock = wakeLock
      ?: (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MusicPlayer:lecture")
        .also {
          it.setReferenceCounted(false)
          wakeLock = it
        }
    if (on) lock.acquire(6 * 60 * 60 * 1000L) else if (lock.isHeld) lock.release()
  }

  fun shutdown() {
    holdWakeLock(false)
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Appli balayée depuis les applications récentes : on ferme tout, musique comprise.
    shutdown()
    super.onTaskRemoved(rootIntent)
    android.os.Process.killProcess(android.os.Process.myPid())
  }

  override fun onDestroy() {
    holdWakeLock(false)
    try {
      unregisterReceiver(screenOff)
    } catch (e: Exception) {
    }
    session.release()
    if (instance === this) instance = null
    super.onDestroy()
  }
}
`,
);

fs.writeFileSync(
  path.join(kotlinDir, "UpdateBridge.kt"),
  `package ${pkg}

import android.app.Activity
import android.app.DownloadManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

class UpdateFileProvider : FileProvider()

data class Release(val version: String, val url: String, val size: Long, val sha256: String)

/**
 * Mises à jour : recherche de la dernière version sur GitHub (APK du processeur du
 * téléphone de préférence), téléchargement confié au service de téléchargement d'Android
 * (connexion lente, coupure, nouvel essai, appli fermée), installation, et notifications
 * « Mise à jour disponible » / « Prête à installer ».
 */
object Updates {
  private const val RELEASES = "https://api.github.com/repos/LoickAmg/Music-Player/releases?per_page=15"
  private const val PREFS = "music-player-updates"
  private const val CHANNEL = "updates"
  private const val NOTIFY_AVAILABLE = 21
  private const val NOTIFY_READY = 22
  private const val JOB_ID = 4242
  private const val APK_NAME = "Music-Player-mise-a-jour.apk"

  /** Vrai pendant que la page suit le téléchargement (pas de notification « prête » en double). */
  @Volatile var watchedByPage = false

  fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun abi(): String =
    when (Build.SUPPORTED_ABIS.firstOrNull()) {
      "arm64-v8a" -> "arm64"
      "armeabi-v7a" -> "armv7"
      "x86_64" -> "x86_64"
      else -> "x86"
    }

  private fun versionKey(v: String): List<Int> =
    v.trimStart('v', 'V').split('.', '-').map { it.toIntOrNull() ?: -1 }.takeWhile { it >= 0 }

  private fun newer(a: List<Int>, b: List<Int>): Boolean {
    for (i in 0 until maxOf(a.size, b.size)) {
      val x = a.getOrElse(i) { 0 }
      val y = b.getOrElse(i) { 0 }
      if (x != y) return x > y
    }
    return false
  }

  fun installedVersion(context: Context): String =
    try {
      context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0"
    } catch (e: Exception) {
      "0"
    }

  /** Version publiée plus récente que celle installée, ou null. */
  fun latest(context: Context): Release? {
    val connection = URL(RELEASES).openConnection() as HttpURLConnection
    connection.connectTimeout = 20000
    connection.readTimeout = 30000
    connection.setRequestProperty("User-Agent", "MusicPlayer")
    connection.setRequestProperty("Accept", "application/vnd.github+json")
    val releases = JSONArray(connection.inputStream.bufferedReader().use { it.readText() })
    var best: Release? = null
    var bestKey = versionKey(installedVersion(context))
    for (i in 0 until releases.length()) {
      val r = releases.getJSONObject(i)
      if (r.optBoolean("draft") || r.optBoolean("prerelease")) continue
      val version = r.optString("tag_name").removePrefix("app-v").removePrefix("v")
      val key = versionKey(version)
      if (!newer(key, bestKey)) continue
      val assets = r.optJSONArray("assets") ?: continue
      var own: JSONObject? = null
      var universal: JSONObject? = null
      var any: JSONObject? = null
      for (j in 0 until assets.length()) {
        val a = assets.getJSONObject(j)
        val name = a.optString("name")
        if (!name.endsWith(".apk")) continue
        if (name == "Music-Player-android-" + abi() + ".apk") own = a
        if (name == "Music-Player-android.apk") universal = a
        if (any == null) any = a
      }
      val chosen = own ?: universal ?: any ?: continue
      best = Release(version, chosen.optString("browser_download_url"), chosen.optLong("size"), digestOf(chosen))
      bestKey = key
    }
    return best
  }

  /** « sha256:9a42… » (champ digest de GitHub) → empreinte en minuscules, ou "" si absente. */
  fun digestOf(asset: JSONObject): String {
    val hex = asset.optString("digest").removePrefix("sha256:").lowercase()
    return if (hex.length == 64 && hex.all { it in '0'..'9' || it in 'a'..'f' }) hex else ""
  }

  /** Empreinte SHA-256 d'un fichier, en minuscules. */
  fun sha256Of(file: File): String {
    val md = java.security.MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(1 shl 16)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        md.update(buffer, 0, n)
      }
    }
    return md.digest().joinToString("") { "%02x".format(it) }
  }

  /** L'APK téléchargé est-il exactement celui publié ? Sinon il est effacé : un fichier abîmé
   *  ou modifié n'est jamais proposé à l'installation. Sans empreinte connue : accepté. */
  fun verifyApk(context: Context): Boolean {
    val expected = prefs(context).getString("download_sha256", null).orEmpty()
    if (expected.isEmpty()) return true
    val file = apkFile(context)
    val ok = file.exists() && try { sha256Of(file) == expected } catch (e: Exception) { false }
    if (!ok) file.delete()
    return ok
  }

  fun apkFile(context: Context): File =
    File(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), APK_NAME)

  /** Lance le téléchargement par Android ; renvoie son identifiant. */
  fun download(context: Context, url: String, version: String, sha256: String): Long {
    // Adresses du projet seulement : la page ne peut pas faire télécharger un autre fichier.
    require(url.startsWith("https://github.com/LoickAmg/Music-Player/releases/download/")) { "adresse de mise à jour refusée." }
    val dm = context.getSystemService(DownloadManager::class.java)
    val previous = prefs(context).getLong("download", -1L)
    if (previous >= 0) dm.remove(previous)
    apkFile(context).delete()
    val request = DownloadManager.Request(Uri.parse(url))
      .setTitle("Music Player " + version)
      .setDescription("Téléchargement de la mise à jour")
      .setMimeType("application/vnd.android.package-archive")
      .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
      .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, APK_NAME)
      .setAllowedOverMetered(true)
      .setAllowedOverRoaming(true)
    val id = dm.enqueue(request)
    prefs(context).edit().putLong("download", id).putString("download_version", version)
      .putString("download_url", url).putString("download_sha256", sha256.lowercase()).apply()
    context.getSystemService(NotificationManager::class.java).cancel(NOTIFY_AVAILABLE)
    return id
  }

  /** État d'un téléchargement : statut, raison, octets reçus, taille totale. */
  fun query(context: Context, id: Long): LongArray? {
    val dm = context.getSystemService(DownloadManager::class.java)
    dm.query(DownloadManager.Query().setFilterById(id))?.use { c ->
      if (!c.moveToFirst()) return null
      return longArrayOf(
        c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)).toLong(),
        c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)).toLong(),
        c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)),
        c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)),
      )
    }
    return null
  }

  fun reasonText(status: Int, reason: Int): String =
    when (reason) {
      DownloadManager.PAUSED_WAITING_FOR_NETWORK -> "En attente du réseau…"
      DownloadManager.PAUSED_WAITING_TO_RETRY -> "Connexion lente ou coupée : nouvel essai automatique…"
      DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "En attente du Wi-Fi…"
      DownloadManager.ERROR_INSUFFICIENT_SPACE -> "Espace de stockage insuffisant."
      DownloadManager.ERROR_HTTP_DATA_ERROR, DownloadManager.ERROR_CANNOT_RESUME -> "Connexion interrompue."
      DownloadManager.ERROR_DEVICE_NOT_FOUND -> "Stockage indisponible."
      in 500..599 -> "Le serveur de téléchargement (GitHub) ne répond pas pour l'instant."
      else -> if (status == DownloadManager.STATUS_FAILED) "Téléchargement interrompu (code " + reason + ")." else "Téléchargement en pause…"
    }

  fun installIntent(context: Context): Intent =
    Intent(Intent.ACTION_VIEW)
      .setDataAndType(
        FileProvider.getUriForFile(context, context.packageName + ".updates", apkFile(context)),
        "application/vnd.android.package-archive",
      )
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)

  private fun ensureChannel(context: Context) {
    val channel = NotificationChannel(CHANNEL, "Mises à jour", NotificationManager.IMPORTANCE_DEFAULT)
    channel.description = "Nouvelle version de Music Player disponible ou prête à installer"
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
  }

  private fun smallIcon(context: Context): Int =
    context.resources.getIdentifier("ic_stat_music", "drawable", context.packageName)
      .takeIf { it != 0 } ?: android.R.drawable.stat_sys_download_done

  /** Notification « Mise à jour disponible », une seule fois par version. */
  fun notifyAvailable(context: Context, release: Release) {
    val prefs = prefs(context)
    if (prefs.getString("notified", null) == release.version) return
    prefs.edit()
      .putString("notified", release.version)
      .putString("pending_url", release.url)
      .putString("pending_version", release.version)
      .putString("pending_sha256", release.sha256)
      .apply()
    ensureChannel(context)
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, 1, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val update = PendingIntent.getBroadcast(
      context,
      2,
      Intent(context, UpdateNowReceiver::class.java),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val megabytes = if (release.size > 0) " (" + (release.size / 1_000_000) + " Mo)" else ""
    val notification = Notification.Builder(context, CHANNEL)
      .setSmallIcon(smallIcon(context))
      .setContentTitle("Mise à jour disponible")
      .setContentText("Music Player " + release.version + " est prête à être installée" + megabytes + ".")
      .setContentIntent(open)
      .setAutoCancel(true)
      .addAction(
        Notification.Action.Builder(
          android.graphics.drawable.Icon.createWithResource(context, android.R.drawable.stat_sys_download),
          "Mettre à jour",
          update,
        ).build(),
      )
      .build()
    context.getSystemService(NotificationManager::class.java).notify(NOTIFY_AVAILABLE, notification)
  }

  /** Notification « Prête à installer » : un appui ouvre l'installation d'Android. */
  fun notifyReady(context: Context, version: String) {
    ensureChannel(context)
    val install = PendingIntent.getActivity(
      context,
      3,
      installIntent(context),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val notification = Notification.Builder(context, CHANNEL)
      .setSmallIcon(smallIcon(context))
      .setContentTitle("Mise à jour prête")
      .setContentText("Touchez pour installer Music Player " + version + ".")
      .setContentIntent(install)
      .setAutoCancel(true)
      .build()
    context.getSystemService(NotificationManager::class.java).notify(NOTIFY_READY, notification)
  }

  /** Vérification périodique (environ 3 fois par jour), même appli fermée ou après un redémarrage. */
  fun schedule(context: Context) {
    val scheduler = context.getSystemService(JobScheduler::class.java)
    if (scheduler.getPendingJob(JOB_ID) != null) return
    val job = JobInfo.Builder(JOB_ID, ComponentName(context, UpdateCheckJob::class.java))
      .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
      .setPeriodic(8 * 60 * 60 * 1000L)
      .setPersisted(true)
      .build()
    try {
      scheduler.schedule(job)
    } catch (e: Exception) {
      // planification refusée par le système : la vérification au lancement suffit
    }
  }
}

/** Vérification en arrière-plan. */
class UpdateCheckJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    Thread {
      try {
        Updates.latest(this)?.let { Updates.notifyAvailable(this, it) }
      } catch (e: Exception) {
        // hors ligne : prochaine vérification plus tard
      }
      jobFinished(params, false)
    }.start()
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean = true
}

/** Bouton « Mettre à jour » de la notification : téléchargement de la version annoncée. */
class UpdateNowReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val prefs = Updates.prefs(context)
    val url = prefs.getString("pending_url", null) ?: return
    try {
      Updates.download(context, url, prefs.getString("pending_version", null) ?: "", prefs.getString("pending_sha256", null) ?: "")
    } catch (e: Exception) {
      // Adresse refusée ou service de téléchargement indisponible : la notification reste.
    }
  }
}

/** Téléchargement terminé (appli ouverte ou non) : notification « Prête à installer ». */
class UpdateDownloadedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
    val prefs = Updates.prefs(context)
    if (id < 0 || id != prefs.getLong("download", -1L) || Updates.watchedByPage) return
    val state = Updates.query(context, id) ?: return
    if (state[0].toInt() != DownloadManager.STATUS_SUCCESSFUL) return
    // Empreinte (≈60 Mo) calculée hors du fil principal.
    val pending = goAsync()
    Thread {
      try {
        if (Updates.verifyApk(context)) {
          prefs.edit().remove("sha_retry").apply()
          Updates.notifyReady(context, prefs.getString("download_version", null) ?: "")
        } else if (!prefs.getBoolean("sha_retry", false)) {
          // Fichier abîmé : un seul nouvel essai ; ensuite, rien n'est proposé à l'installation.
          prefs.edit().putBoolean("sha_retry", true).apply()
          val url = prefs.getString("download_url", null)
          if (url != null) {
            Updates.download(context, url, prefs.getString("download_version", null) ?: "", prefs.getString("download_sha256", null) ?: "")
          }
        } else {
          prefs.edit().remove("sha_retry").apply()
        }
      } catch (e: Exception) {
      } finally {
        pending.finish()
      }
    }.start()
  }
}

/**
 * Mise à jour depuis l'appli (window.AndroidUpdate) : téléchargement par Android, puis
 * installation. Avancement renvoyé à la page par window.__mpUpdate(étape, valeur) :
 * « progress » (0 à 1, ou -1), « waiting » (message), « permission », « ready », « error ».
 */
class UpdateBridge(private val activity: Activity) {
  @Volatile private var installPending = false

  @JavascriptInterface
  fun download(url: String, version: String, sha256: String) {
    val id = try {
      Updates.download(activity, url, version, sha256)
    } catch (e: Exception) {
      report("error", JSONObject.quote(e.message ?: e.toString()))
      return
    }
    Updates.watchedByPage = true
    Thread { watch(id, url, version, sha256) }.start()
  }

  /** Échec passager (serveur de GitHub surchargé, réponse 5xx ; connexion coupée) : on
   *  relance tout seul, de plus en plus espacé, avant d'abandonner. */
  private fun transient(reason: Int): Boolean =
    reason in 500..599 || reason == 408 || reason == 429 ||
      reason == DownloadManager.ERROR_HTTP_DATA_ERROR ||
      reason == DownloadManager.ERROR_CANNOT_RESUME ||
      reason == DownloadManager.ERROR_UNKNOWN

  private fun watch(firstId: Long, url: String, version: String, sha256: String) {
    val delays = longArrayOf(10, 30, 60, 120)
    var id = firstId
    var attempt = 0
    var damaged = 0
    while (true) {
      val state = Updates.query(activity, id)
      if (state == null) {
        Updates.watchedByPage = false
        report("error", JSONObject.quote("Téléchargement annulé."))
        return
      }
      val status = state[0].toInt()
      when (status) {
        DownloadManager.STATUS_SUCCESSFUL -> {
          report("waiting", JSONObject.quote("Vérification du fichier…"))
          if (!Updates.verifyApk(activity)) {
            // Contenu différent de l'APK publié (téléchargement abîmé) : effacé, un nouvel essai.
            if (damaged++ < 1) {
              report("waiting", JSONObject.quote("Fichier abîmé pendant le téléchargement : nouvel essai…"))
              id = try {
                Updates.download(activity, url, version, sha256)
              } catch (e: Exception) {
                Updates.watchedByPage = false
                report("error", JSONObject.quote(e.message ?: e.toString()))
                return
              }
              continue
            }
            Updates.watchedByPage = false
            report("error", JSONObject.quote("le fichier reçu ne correspond pas à la version publiée (abîmé deux fois). Réessaie plus tard ou sur un autre réseau."))
            return
          }
          Updates.watchedByPage = false
          report("progress", "1")
          activity.runOnUiThread { launchInstaller() }
          return
        }
        DownloadManager.STATUS_FAILED -> {
          val reason = state[1].toInt()
          if (transient(reason) && attempt < delays.size) {
            val wait = delays[attempt++]
            for (left in wait downTo 1) {
              report("waiting", JSONObject.quote("Serveur de GitHub surchargé : nouvel essai dans " + left + " s (" + attempt + "/" + delays.size + ")…"))
              Thread.sleep(1000)
            }
            id = try {
              Updates.download(activity, url, version, sha256)
            } catch (e: Exception) {
              Updates.watchedByPage = false
              report("error", JSONObject.quote(e.message ?: e.toString()))
              return
            }
            continue
          }
          Updates.watchedByPage = false
          report("error", JSONObject.quote(Updates.reasonText(status, reason)))
          return
        }
        DownloadManager.STATUS_PAUSED ->
          report("waiting", JSONObject.quote(Updates.reasonText(status, state[1].toInt())))
        else -> report("progress", if (state[3] > 0) (state[2].toDouble() / state[3]).toString() else "-1")
      }
      Thread.sleep(500)
    }
  }

  /** Après le passage par les réglages d'Android : l'installation reprend si autorisée. */
  fun resumePending() {
    if (!installPending) return
    if (Build.VERSION.SDK_INT < 26 || activity.packageManager.canRequestPackageInstalls()) {
      installPending = false
      launchInstaller()
    }
  }

  private fun launchInstaller() {
    if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
      installPending = true
      report("permission", "0")
      activity.startActivity(
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)),
      )
      return
    }
    try {
      activity.startActivity(Updates.installIntent(activity))
      report("ready", "1")
    } catch (e: Exception) {
      report("error", JSONObject.quote(e.message ?: e.toString()))
    }
  }

  /** Secours : la page de téléchargement du projet dans le navigateur (adresses du projet seulement). */
  @JavascriptInterface
  fun openInBrowser(url: String) {
    if (!url.startsWith("https://github.com/LoickAmg/Music-Player/")) return
    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  /** Faux si l'économiseur de batterie peut empêcher la vérification en arrière-plan. */
  @JavascriptInterface
  fun backgroundAllowed(): Boolean =
    activity.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(activity.packageName)

  @JavascriptInterface
  fun openBatterySettings() {
    try {
      activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
    } catch (e: Exception) {
      activity.startActivity(Intent(Settings.ACTION_SETTINGS))
    }
  }

  private fun report(stage: String, value: String) {
    val view = MediaCommands.webView ?: return
    view.post {
      view.evaluateJavascript("window.__mpUpdate && window.__mpUpdate('" + stage + "', " + value + ")", null)
    }
  }
}
`,
);

fs.writeFileSync(
  path.join(kotlinDir, "AudioFiles.kt"),
  `package ${pkg}

import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.File

/** Chemin lisible d'un fichier audio reçu par « Ouvrir avec ». */
object AudioFiles {
  fun resolve(context: Context, uri: Uri, type: String?): String? {
    if (uri.scheme == "file") return uri.path
    // Chemin réel quand le fournisseur le connaît (musique, téléchargements…).
    try {
      context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DATA), null, null, null)?.use { c ->
        val i = c.getColumnIndex(MediaStore.MediaColumns.DATA)
        if (i >= 0 && c.moveToFirst()) {
          val p = c.getString(i)
          if (p != null && File(p).canRead()) return p
        }
      }
    } catch (e: Exception) {
      // fournisseur sans chemin (messagerie, nuage…) : copie ci-dessous
    }
    // Sinon copie dans l'espace de l'appli (WhatsApp, Drive…).
    return try {
      var name = displayName(context, uri) ?: "morceau"
      name = name.filter { it.isLetterOrDigit() || it in " ._-()[]&,!'" }.ifBlank { "morceau" }
      if (!name.contains('.')) {
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(type ?: context.contentResolver.getType(uri))
        if (ext != null) name = name + "." + ext
      }
      val dir = File(context.filesDir, "ouverts").apply { mkdirs() }
      val out = File(dir, name)
      val input = context.contentResolver.openInputStream(uri) ?: return null
      input.use { src -> out.outputStream().use { src.copyTo(it) } }
      out.absolutePath
    } catch (e: Exception) {
      null
    }
  }

  private fun displayName(context: Context, uri: Uri): String? =
    try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
      }
    } catch (e: Exception) {
      null
    }
}
`,
);

// 3 ter. Partage (export .mpshare) : feuille de partage du système (WhatsApp, Bluetooth,
// e-mail, Drive…) sur un fichier déjà préparé par l'appli dans son dossier « partages/ ».
fs.writeFileSync(
  path.join(kotlinDir, "ShareBridge.kt"),
  `package ${pkg}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File

class ShareFileProvider : FileProvider()

/** Service de premier plan pendant un partage (envoi ou réception) : notification avec
 *  l'avancement, processeur et Wi-Fi gardés éveillés. Sans lui, Android suspend l'appli peu
 *  après le passage en arrière-plan et le transfert (threads Rust) s'arrête. */
class TransferService : Service() {
  companion object {
    private const val CHANNEL = "partages"
    private const val NOTIFICATION_ID = 7302
    @Volatile var instance: TransferService? = null

    fun show(context: Context, text: String, percent: Int) {
      val running = instance
      if (running != null) {
        running.update(text, percent)
        return
      }
      val intent = Intent(context, TransferService::class.java)
        .putExtra("text", text)
        .putExtra("percent", percent)
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
      } catch (e: Exception) {
        // Démarrage refusé (appli déjà en arrière-plan) : le transfert continue tant
        // qu'Android laisse l'appli en vie.
      }
    }

    fun hide() {
      instance?.finish()
    }
  }

  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    instance = this
    val notification = build(intent?.getStringExtra("text") ?: "Partage en cours", intent?.getIntExtra("percent", -1) ?: -1)
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (e: Exception) {
      getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification)
    }
    hold()
    return START_NOT_STICKY
  }

  fun update(text: String, percent: Int) {
    getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, build(text, percent))
  }

  private fun build(text: String, percent: Int): Notification {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL) == null) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Partages", NotificationManager.IMPORTANCE_LOW))
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    return builder
      .setSmallIcon(android.R.drawable.stat_sys_upload)
      .setContentTitle("Partage en cours")
      .setContentText(text.take(200))
      .setContentIntent(open)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setProgress(100, percent.coerceIn(0, 100), percent < 0)
      .build()
  }

  private fun hold() {
    if (wakeLock == null) {
      wakeLock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MusicPlayer:partage")
        .also { it.setReferenceCounted(false); it.acquire(6 * 60 * 60 * 1000L) }
    }
    if (wifiLock == null) {
      @Suppress("DEPRECATION")
      wifiLock = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
        .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "MusicPlayer:partage")
        .also { it.setReferenceCounted(false); it.acquire() }
    }
  }

  fun finish() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wifiLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    wifiLock = null
    instance = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    wakeLock?.let { if (it.isHeld) it.release() }
    wifiLock?.let { if (it.isHeld) it.release() }
    super.onDestroy()
  }
}

/** Partage un fichier déjà exporté par l'appli (archive .mpshare) via la feuille de partage
 *  du système. Appelé depuis la page (window.AndroidShare) juste après un export réussi. */
class ShareBridge(private val context: Context) {
  @JavascriptInterface
  fun share(path: String): Boolean {
    return try {
      val file = File(path).canonicalFile
      // Seule une archive préparée par l'appli dans son cache est acceptée (commands.rs,
      // share_temp_dir : cache de Tauri = cacheDir), jamais un chemin arbitraire de la page.
      val base = context.cacheDir.canonicalFile
      if (!file.isFile || !file.path.startsWith(base.path + File.separator)) return false
      val uri = FileProvider.getUriForFile(context, context.packageName + ".shares", file)
      val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension) ?: "application/octet-stream"
      val send = Intent(Intent.ACTION_SEND).apply {
        type = mime
        putExtra(Intent.EXTRA_STREAM, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (e: Exception) {
      false
    }
  }

  /** Notification « partage en cours » (percent : 0 à 100, -1 si inconnu). */
  @JavascriptInterface
  fun transferNotice(text: String, percent: Int) {
    TransferService.show(context, text, percent)
  }

  @JavascriptInterface
  fun transferDone() {
    TransferService.hide()
  }

  /** Texte à partager (code de partage à distance, à envoyer par messagerie). */
  @JavascriptInterface
  fun shareText(text: String): Boolean {
    return try {
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text.take(2000))
      }
      context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      true
    } catch (e: Exception) {
      false
    }
  }
}
`,
);

// 3 quater. Suppression de fichiers audio (doublons) : Android ne laisse pas une appli
// effacer la musique d'une autre sans l'accord de la personne, demandé par le système.
fs.writeFileSync(
  path.join(kotlinDir, "DeleteBridge.kt"),
  `package ${pkg}

import android.Manifest
import android.app.Activity
import android.app.RecoverableSecurityException
import android.content.ContentUris
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import java.io.File

/** window.AndroidFiles.deleteFiles(chemins JSON) : vrai si une demande est en cours, dont la
 *  réponse revient par window.__mpDeleted(accord). Seuls des fichiers audio connus de
 *  MediaStore (la musique du téléphone) peuvent être visés. */
class DeleteBridge(private val activity: Activity) {
  companion object {
    const val REQUEST = 4207

    fun done(ok: Boolean) {
      MediaCommands.webView?.post {
        MediaCommands.webView?.evaluateJavascript("window.__mpDeleted && window.__mpDeleted(" + ok + ")", null)
      }
    }
  }

  @JavascriptInterface
  fun deleteFiles(json: String): Boolean {
    return try {
      val paths = JSONArray(json).let { a -> (0 until a.length()).map { a.getString(it) } }
      val targets = paths.mapNotNull { p -> uriFor(p)?.let { p to it } }
      val uris = targets.map { it.second }
      if (uris.isEmpty()) return false
      when {
        Build.VERSION.SDK_INT >= 30 -> {
          val request = MediaStore.createDeleteRequest(activity.contentResolver, uris)
          activity.runOnUiThread {
            activity.startIntentSenderForResult(request.intentSender, REQUEST, null, 0, 0, 0)
          }
          true
        }
        Build.VERSION.SDK_INT == 29 -> {
          // Android 10 : accord demandé fichier par fichier ; la page relance pour la suite.
          for (uri in uris) {
            try {
              activity.contentResolver.delete(uri, null, null)
            } catch (e: RecoverableSecurityException) {
              activity.runOnUiThread {
                activity.startIntentSenderForResult(e.userAction.actionIntent.intentSender, REQUEST, null, 0, 0, 0)
              }
              return true
            }
          }
          done(true)
          true
        }
        else -> {
          val permission = Manifest.permission.WRITE_EXTERNAL_STORAGE
          if (ContextCompat.checkSelfPermission(activity, permission) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(activity, arrayOf(permission), 2)
            return false
          }
          var ok = true
          for ((path, uri) in targets) {
            val file = File(path)
            if (!(file.exists() && file.delete()) && activity.contentResolver.delete(uri, null, null) == 0) ok = false
          }
          done(ok)
          true
        }
      }
    } catch (e: Exception) {
      false
    }
  }

  /** Réglages « Applis par défaut » du téléphone (sinon la fiche de l'appli). */
  @JavascriptInterface
  fun openDefaultApps(): Boolean {
    for (action in listOf(android.provider.Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS, android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS)) {
      try {
        val intent = android.content.Intent(action).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
        if (action == android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS) {
          intent.data = Uri.fromParts("package", activity.packageName, null)
        }
        activity.startActivity(intent)
        return true
      } catch (e: Exception) {
        // réglage absent sur ce téléphone : suivant
      }
    }
    return false
  }

  private fun uriFor(path: String): Uri? {
    val collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    @Suppress("DEPRECATION")
    activity.contentResolver.query(
      collection,
      arrayOf(MediaStore.Audio.Media._ID),
      MediaStore.Audio.Media.DATA + "=?",
      arrayOf(path),
      null,
    )?.use { cursor ->
      if (cursor.moveToFirst()) return ContentUris.withAppendedId(collection, cursor.getLong(0))
    }
    return null
  }
}
`,
);

// 3 quinquies. Avis reçus (administrateur) : vérification en arrière-plan toutes les heures
// environ, notification d'un nouvel avis même appli fermée (même modèle que UpdateCheckJob).
fs.writeFileSync(
  path.join(kotlinDir, "AvisWatch.kt"),
  `package ${pkg}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object AvisWatch {
  private const val PREFS = "music-player-avis"
  private const val CHANNEL = "avis"
  private const val JOB_ID = 4243
  private const val NOTIFY = 31

  fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun watch(context: Context, base: String, code: String, notified: Long) {
    prefs(context).edit().putString("base", base).putString("code", code).putLong("notified", notified).apply()
    val scheduler = context.getSystemService(JobScheduler::class.java)
    if (scheduler.getPendingJob(JOB_ID) != null) return
    val job = JobInfo.Builder(JOB_ID, ComponentName(context, AvisCheckJob::class.java))
      .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
      .setPeriodic(60 * 60 * 1000L)
      .setPersisted(true)
      .build()
    try {
      scheduler.schedule(job)
    } catch (e: Exception) {
      // planification refusée : la vérification appli ouverte suffit
    }
  }

  fun stop(context: Context) {
    prefs(context).edit().clear().apply()
    context.getSystemService(JobScheduler::class.java).cancel(JOB_ID)
  }

  /** Nouveaux avis depuis la dernière notification : notification du système. */
  fun check(context: Context) {
    val prefs = prefs(context)
    val base = prefs.getString("base", null) ?: return
    val code = prefs.getString("code", null) ?: return
    val connection = URL(base + "/v1/avis/nouveaux").openConnection() as HttpURLConnection
    connection.requestMethod = "POST"
    connection.doOutput = true
    connection.connectTimeout = 15000
    connection.readTimeout = 15000
    connection.outputStream.use { it.write(JSONObject().put("admin", code).toString().toByteArray()) }
    if (connection.responseCode != 200) return
    val body = JSONObject(connection.inputStream.bufferedReader().readText())
    val count = body.optInt("nouveaux", 0)
    val last = body.optJSONObject("dernier") ?: return
    val at = last.optLong("at", 0L)
    if (at <= prefs.getLong("notified", 0L)) return
    prefs.edit().putLong("notified", at).apply()
    val manager = context.getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL) == null) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Avis reçus", NotificationManager.IMPORTANCE_DEFAULT))
    }
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, 5, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val message = last.optString("message").let { if (it.length > 90) it.take(90) + "…" else it }
    val notification = Notification.Builder(context, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_dialog_email)
      .setContentTitle(if (count > 1) "$count nouveaux avis sur Music Player" else "Nouvel avis sur Music Player")
      .setContentText(message)
      .setStyle(Notification.BigTextStyle().bigText(message))
      .setContentIntent(open)
      .setAutoCancel(true)
      .build()
    manager.notify(NOTIFY, notification)
  }
}

class AvisCheckJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    Thread {
      try {
        AvisWatch.check(this)
      } catch (e: Exception) {
        // hors ligne : prochaine vérification plus tard
      }
      jobFinished(params, false)
    }.start()
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean = true
}

/** window.AndroidAvis : la page transmet l'accès administrateur (et la dernière notification). */
class AvisBridge(private val context: Context) {
  @JavascriptInterface
  fun watch(base: String, code: String, notified: Double) {
    AvisWatch.watch(context, base, code, notified.toLong())
  }

  @JavascriptInterface
  fun stop() {
    AvisWatch.stop(context)
  }
}
`,
);

// 3 quinquies. Proches : messages et demandes signalés appli fermée (tâche de fond).
fs.writeFileSync(
  path.join(kotlinDir, "ProchesWatch.kt"),
  `package ${pkg}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object ProchesWatch {
  /** Appli à l'écran : la page prévient elle-même (pas de notification en double). */
  @Volatile var visible = false
  private const val PREFS = "music-player-proches"
  private const val CHANNEL = "proches"
  private const val JOB_ID = 4244
  private const val NOTIFY = 32

  fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun watch(context: Context, base: String, code: String, secret: String, since: Long, names: String) {
    val known = prefs(context).getLong("since", 0L)
    prefs(context).edit().putString("base", base).putString("code", code).putString("secret", secret).putLong("since", maxOf(known, since)).putString("names", names).apply()
    val scheduler = context.getSystemService(JobScheduler::class.java)
    if (scheduler.getPendingJob(JOB_ID) != null) return
    val job = JobInfo.Builder(JOB_ID, ComponentName(context, ProchesCheckJob::class.java))
      .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
      .setPeriodic(15 * 60 * 1000L)
      .setPersisted(true)
      .build()
    try {
      scheduler.schedule(job)
    } catch (e: Exception) {
      // planification refusée : les messages arrivent à la prochaine ouverture
    }
  }

  fun stop(context: Context) {
    prefs(context).edit().clear().apply()
    context.getSystemService(JobScheduler::class.java).cancel(JOB_ID)
    ProchesService.stop(context)
  }

  /** Nouveautés du journal du profil depuis la dernière fois : une notification. */
  fun check(context: Context) {
    if (visible) return
    val prefs = prefs(context)
    val base = prefs.getString("base", null) ?: return
    val code = prefs.getString("code", null) ?: return
    val secret = prefs.getString("secret", null) ?: return
    val since = prefs.getLong("since", 0L)
    val connection = URL(base + "/v1/profil/" + code + "/journal").openConnection() as HttpURLConnection
    connection.requestMethod = "POST"
    connection.doOutput = true
    connection.connectTimeout = 15000
    connection.readTimeout = 15000
    connection.outputStream.use { it.write(JSONObject().put("secret", secret).put("depuis", since + 1).toString().toByteArray()) }
    if (connection.responseCode != 200) return
    val entries = JSONObject(connection.inputStream.bufferedReader().readText()).optJSONArray("entrees") ?: return
    val names = try { JSONObject(prefs.getString("names", "{}") ?: "{}") } catch (e: Exception) { JSONObject() }
    var latest = since
    var words = 0
    var requests = 0
    var who = ""
    for (i in 0 until entries.length()) {
      val e = entries.getJSONObject(i)
      latest = maxOf(latest, e.optLong("at", 0L))
      if (e.optBoolean("moi", false)) continue
      val type = e.optString("type")
      if (type == "mot") words++ else if (type == "demande") requests++ else continue
      val from = e.optString("de")
      who = names.optString(from).ifBlank { e.optString("nom") }
    }
    prefs.edit().putLong("since", latest).apply()
    if (words + requests == 0) return
    val manager = context.getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL) == null) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Messages et demandes des proches", NotificationManager.IMPORTANCE_DEFAULT))
    }
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, 6, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val title = when {
      words > 1 -> "" + words + " nouveaux messages"
      words == 1 -> if (who.isBlank()) "Nouveau message" else "Message de " + who
      requests > 1 -> "" + requests + " demandes d'ajout"
      else -> if (who.isBlank()) "Demande d'ajout" else who + " veut vous ajouter"
    }
    val notification = Notification.Builder(context, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_dialog_email)
      .setContentTitle(title)
      .setContentText("Music Player · Proches")
      .setContentIntent(open)
      .setAutoCancel(true)
      .build()
    manager.notify(NOTIFY, notification)
  }
}

class ProchesCheckJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    Thread {
      try {
        ProchesWatch.check(this)
      } catch (e: Exception) {
        // hors ligne : prochaine vérification plus tard
      }
      jobFinished(params, false)
    }.start()
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean = true
}

/**
 * Notifications instantanées (option des Réglages) : un service discret qui reste actif et lit le
 * journal du profil chaque minute, appli fermée. Sans les services Google (Huawei…), c'est le seul
 * moyen fiable : la tâche planifiée d'Android peut attendre des heures. Une notification
 * permanente, la plus discrète possible, le signale (Android l'exige).
 */
class ProchesService : Service() {
  companion object {
    private const val CHANNEL = "joignable"
    private const val NOTIFICATION_ID = 7303
    private const val EVERY = 60_000L

    fun start(context: Context) {
      val intent = Intent(context, ProchesService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
      } catch (e: Exception) {
        // démarrage refusé (appli en arrière-plan) : il repartira à la prochaine ouverture
      }
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, ProchesService::class.java))
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private val tick = object : Runnable {
    override fun run() {
      Thread {
        try {
          ProchesWatch.check(this@ProchesService)
        } catch (e: Exception) {
          // hors ligne : au prochain tour
        }
      }.start()
      handler.postDelayed(this, EVERY)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL) == null) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Rester joignable", NotificationManager.IMPORTANCE_MIN))
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 8, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    val notification = builder
      .setSmallIcon(android.R.drawable.ic_dialog_email)
      .setContentTitle("Music Player reste joignable")
      .setContentText("Messages et sons de vos proches, même appli fermée")
      .setContentIntent(open)
      .setOngoing(true)
      .setShowWhen(false)
      .build()
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (e: Exception) {
      stopSelf()
      return START_NOT_STICKY
    }
    handler.removeCallbacks(tick)
    handler.post(tick)
    return START_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacks(tick)
    super.onDestroy()
  }
}

/** window.AndroidProches : la page transmet le profil et où elle en est du journal. */
class ProchesBridge(private val context: Context) {
  /** Notifications instantanées : marche ou arrêt du service, retenu pour les prochains lancements. */
  @JavascriptInterface
  fun instant(on: Boolean) {
    ProchesWatch.prefs(context).edit().putBoolean("instant", on).apply()
    if (on) ProchesService.start(context) else ProchesService.stop(context)
  }

  @JavascriptInterface
  fun watch(base: String, code: String, secret: String, since: Double, names: String) {
    ProchesWatch.watch(context, base, code, secret, since.toLong(), names)
  }

  @JavascriptInterface
  fun stop() {
    ProchesWatch.stop(context)
  }
}
`,
);

// 3 bis. Personnalisation : icône de l'écran d'accueil, raccourci avec photo, mode sombre.
fs.writeFileSync(
  path.join(kotlinDir, "LookBridge.kt"),
  `package ${pkg}

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.content.res.Configuration
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.os.Build
import android.webkit.JavascriptInterface
import java.io.File

class LookBridge(private val context: Context) {
  private val icons = listOf(${iconVariants.map((id) => `"${id}"`).join(", ")})

  private fun alias(id: String) = ComponentName(context, "${pkg}.Icon_" + id)

  @JavascriptInterface
  fun systemDark(): Boolean =
    (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

  @JavascriptInterface
  fun currentIcon(): String {
    val pm = context.packageManager
    for (id in icons) {
      val state = pm.getComponentEnabledSetting(alias(id))
      val enabled = state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
        (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && id == "origine")
      if (enabled) return id
    }
    return "origine"
  }

  /** Active l'icône choisie, puis désactive les autres : jamais d'instant sans icône. */
  @JavascriptInterface
  fun setIcon(id: String): Boolean {
    if (id !in icons) return false
    return try {
      val pm = context.packageManager
      pm.setComponentEnabledSetting(alias(id), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
      for (other in icons) {
        if (other != id) {
          pm.setComponentEnabledSetting(alias(other), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
        }
      }
      true
    } catch (e: Exception) {
      false
    }
  }

  @JavascriptInterface
  fun canPinShortcut(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      context.getSystemService(ShortcutManager::class.java)?.isRequestPinShortcutSupported == true

  /** Raccourci sur l'écran d'accueil avec l'image donnée (préparée par l'appli, dans son
   *  propre dossier : aucun autre fichier n'est accepté). Android demande confirmation. */
  @JavascriptInterface
  fun pinShortcut(label: String, path: String): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    return try {
      val file = File(path).canonicalFile
      if (!file.isFile || !file.path.startsWith(context.dataDir.canonicalPath + File.separator)) return false
      val bitmap = BitmapFactory.decodeFile(file.path) ?: return false
      val manager = context.getSystemService(ShortcutManager::class.java) ?: return false
      if (!manager.isRequestPinShortcutSupported) return false
      val intent = Intent(context, MainActivity::class.java)
        .setAction(Intent.ACTION_MAIN)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val info = ShortcutInfo.Builder(context, "photo-" + System.currentTimeMillis())
        .setShortLabel(label.trim().take(24).ifBlank { "Music Player" })
        .setIcon(Icon.createWithAdaptiveBitmap(bitmap))
        .setIntent(intent)
        .build()
      manager.requestPinShortcut(info, null)
    } catch (e: Exception) {
      false
    }
  }
}
`,
);

// 3 sexies. Lecteur plein écran sur l'écran verrouillé (option B, façon Apple Music, 0.15.0) :
// option désactivée d'office. Quand l'écran s'éteint avec un morceau chargé, une notification
// « plein écran » (seul moyen permis par Android 10+ pour ouvrir une activité depuis l'arrière-
// plan) prépare notre lecteur derrière l'écran noir ; au réveil, il s'affiche par-dessus
// l'écran verrouillé. Il ne montre que la lecture (pochette, titre, avancement, commandes) :
// rien d'autre de l'appli n'est accessible sans déverrouiller. Glisser vers le haut demande le
// déverrouillage au système, puis le lecteur se ferme. La notification de lecture et les
// commandes d'Android restent comme avant.
fs.writeFileSync(
  path.join(kotlinDir, "LockPlayer.kt"),
  `package ${pkg}

import android.app.Activity
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RenderEffect
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextClock
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/** Réglage et autorisation du lecteur sur l'écran verrouillé. */
object LockScreen {
  private const val CHANNEL = "lockscreen"
  const val NOTIFY_ID = 71

  fun prefs(context: Context) = context.getSharedPreferences("ecran-verrouille", Context.MODE_PRIVATE)

  fun enabled(context: Context): Boolean = prefs(context).getBoolean("on", false)

  /** Android 14 et plus : la personne doit permettre les notifications plein écran à l'appli. */
  fun allowed(context: Context): Boolean =
    Build.VERSION.SDK_INT < 34 || context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()

  /** Écran éteint avec un morceau chargé : le lecteur est préparé derrière l'écran noir. */
  fun onScreenOff(context: Context) {
    if (Build.VERSION.SDK_INT < 27 || !enabled(context) || !allowed(context) || MediaService.current() == null) return
    val manager = context.getSystemService(NotificationManager::class.java)
    val channel = NotificationChannel(CHANNEL, "Lecteur sur l'écran verrouillé", NotificationManager.IMPORTANCE_HIGH)
    channel.setSound(null, null)
    channel.enableVibration(false)
    channel.setShowBadge(false)
    channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    manager.createNotificationChannel(channel)
    val intent = Intent(context, LockPlayerActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION)
    val pending = PendingIntent.getActivity(context, NOTIFY_ID, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val icon = context.resources.getIdentifier("ic_stat_music", "drawable", context.packageName)
      .takeIf { it != 0 } ?: android.R.drawable.ic_media_play
    val notification = Notification.Builder(context, CHANNEL)
      .setSmallIcon(icon)
      .setContentTitle("Lecture en cours")
      .setCategory(Notification.CATEGORY_TRANSPORT)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setFullScreenIntent(pending, true)
      .setAutoCancel(true)
      .setTimeoutAfter(10_000)
      .build()
    try {
      manager.notify(NOTIFY_ID, notification)
    } catch (e: Exception) {
      // notifications coupées : le lecteur ne s'affichera simplement pas
    }
  }

  fun cancelNotice(context: Context) = context.getSystemService(NotificationManager::class.java).cancel(NOTIFY_ID)

  /** Réglage d'Android où la personne permet les notifications plein écran. */
  fun permissionIntent(context: Context): Intent =
    if (Build.VERSION.SDK_INT >= 34) {
      Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + context.packageName))
    } else {
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
    }
}

/** Réglage depuis la page (window.AndroidLockScreen). */
class LockScreenBridge(private val activity: Activity) {
  @JavascriptInterface
  fun available(): Boolean = Build.VERSION.SDK_INT >= 27

  @JavascriptInterface
  fun enabled(): Boolean = LockScreen.enabled(activity)

  @JavascriptInterface
  fun allowed(): Boolean = LockScreen.allowed(activity)

  @JavascriptInterface
  fun setEnabled(on: Boolean) {
    LockScreen.prefs(activity).edit().putBoolean("on", on).apply()
    if (on && !LockScreen.allowed(activity)) openPermission()
  }

  @JavascriptInterface
  fun openPermission() {
    activity.runOnUiThread {
      try {
        activity.startActivity(LockScreen.permissionIntent(activity))
      } catch (e: Exception) {
        activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + activity.packageName)))
      }
    }
  }
}

/** Commande dessinée (précédent, lecture/pause, suivant) : nette à toutes les tailles. */
class LockControl(context: Context, private val kind: String) : View(context) {
  var playing = false
    set(value) {
      field = value
      invalidate()
    }
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
  private val path = Path()

  private fun triangle(canvas: Canvas, x: Float, cy: Float, h: Float, right: Boolean) {
    val w = h * 0.86f
    path.reset()
    path.moveTo(x, cy - h / 2)
    path.lineTo(if (right) x + w else x - w, cy)
    path.lineTo(x, cy + h / 2)
    path.close()
    canvas.drawPath(path, paint)
  }

  override fun onDraw(canvas: Canvas) {
    val cx = width / 2f
    val cy = height / 2f
    val s = minOf(width, height) * 0.46f
    when (kind) {
      "toggle" ->
        if (playing) {
          val bar = s * 0.3f
          val gap = s * 0.26f
          canvas.drawRoundRect(cx - gap / 2 - bar, cy - s / 2, cx - gap / 2, cy + s / 2, bar / 4, bar / 4, paint)
          canvas.drawRoundRect(cx + gap / 2, cy - s / 2, cx + gap / 2 + bar, cy + s / 2, bar / 4, bar / 4, paint)
        } else {
          triangle(canvas, cx - s * 0.36f, cy, s, true)
        }
      "next" -> {
        val h = s * 0.62f
        triangle(canvas, cx - h * 0.86f, cy, h, true)
        triangle(canvas, cx, cy, h, true)
      }
      else -> {
        val h = s * 0.62f
        triangle(canvas, cx + h * 0.86f, cy, h, false)
        triangle(canvas, cx, cy, h, false)
      }
    }
  }
}

/** Le lecteur plein écran affiché par-dessus l'écran verrouillé. */
class LockPlayerActivity : Activity() {
  private val main = Handler(Looper.getMainLooper())
  private lateinit var backdrop: ImageView
  private lateinit var cover: ImageView
  private lateinit var title: TextView
  private lateinit var artist: TextView
  private lateinit var seek: SeekBar
  private lateinit var elapsed: TextView
  private lateinit var remaining: TextView
  private lateinit var toggle: LockControl
  private var dragging = false
  private var side = 0
  private var downY = 0f
  /** Pochette affichée ; valeur de départ impossible pour que la première soit toujours posée. */
  private var shownCover: Any? = Unit

  private val listener: () -> Unit = { main.post { render() } }
  private val tick = object : Runnable {
    override fun run() {
      refreshProgress()
      main.postDelayed(this, 500)
    }
  }

  /** Déverrouillé (code, empreinte, visage) : le lecteur s'efface. Écran rallumé alors que
   *  l'appareil n'était pas encore verrouillé : idem, on rend ce qui était à l'écran. */
  private val screen = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.action) {
        Intent.ACTION_USER_PRESENT -> finish()
        Intent.ACTION_SCREEN_ON -> main.postDelayed({ if (!locked()) finish() }, 400)
      }
    }
  }

  private fun dp(v: Float): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, resources.displayMetrics).toInt()

  private fun locked(): Boolean = getSystemService(KeyguardManager::class.java).isKeyguardLocked

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(false)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
    }
    LockScreen.cancelNotice(this)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.statusBarColor = Color.TRANSPARENT
    window.navigationBarColor = Color.TRANSPARENT
    setContentView(build())
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_USER_PRESENT)
      addAction(Intent.ACTION_SCREEN_ON)
    }
    if (Build.VERSION.SDK_INT >= 33) registerReceiver(screen, filter, Context.RECEIVER_NOT_EXPORTED) else registerReceiver(screen, filter)
  }

  private fun label(size: Float, alpha: Float, bold: Boolean = false): TextView =
    TextView(this).apply {
      setTextColor(Color.WHITE)
      this.alpha = alpha
      setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
      if (bold) paint.isFakeBoldText = true
      isSingleLine = true
      ellipsize = TextUtils.TruncateAt.END
    }

  private fun build(): View {
    val root = FrameLayout(this)
    root.setBackgroundColor(Color.BLACK)
    backdrop = ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_CROP
      if (Build.VERSION.SDK_INT >= 31) setRenderEffect(RenderEffect.createBlurEffect(90f, 90f, Shader.TileMode.CLAMP)) else alpha = 0.45f
    }
    root.addView(backdrop, FrameLayout.LayoutParams(-1, -1))
    root.addView(View(this).apply {
      background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0x66000000, 0x33000000, 0xCC000000.toInt()))
    }, FrameLayout.LayoutParams(-1, -1))

    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
    }
    root.addView(column, FrameLayout.LayoutParams(-1, -1))
    ViewCompat.setOnApplyWindowInsetsListener(column) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      v.setPadding(dp(28f), bars.top + dp(18f), dp(28f), bars.bottom + dp(14f))
      insets
    }

    column.addView(TextClock(this).apply {
      format12Hour = "HH:mm"
      format24Hour = "HH:mm"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 68f)
      typeface = android.graphics.Typeface.create("sans-serif-light", android.graphics.Typeface.NORMAL)
      gravity = Gravity.CENTER
    })
    column.addView(TextClock(this).apply {
      format12Hour = "EEEE d MMMM"
      format24Hour = "EEEE d MMMM"
      setTextColor(Color.WHITE)
      alpha = 0.8f
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
      gravity = Gravity.CENTER
    })
    column.addView(View(this), LinearLayout.LayoutParams(1, 0, 1f))

    cover = ImageView(this).apply {
      scaleType = ImageView.ScaleType.CENTER_CROP
      setBackgroundColor(0x33FFFFFF)
      clipToOutline = true
      outlineProvider = object : ViewOutlineProvider() {
        override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, dp(18f).toFloat())
      }
      elevation = dp(16f).toFloat()
      contentDescription = "Pochette"
    }
    side = (minOf(resources.displayMetrics.widthPixels * 0.78f, resources.displayMetrics.heightPixels * 0.38f)).toInt()
    column.addView(cover, LinearLayout.LayoutParams(side, side).apply { bottomMargin = dp(26f) })

    title = label(22f, 1f, bold = true)
    artist = label(16f, 0.72f)
    val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    texts.addView(title)
    texts.addView(artist)
    column.addView(texts, LinearLayout.LayoutParams(-1, -2))

    seek = SeekBar(this).apply {
      progressTintList = android.content.res.ColorStateList.valueOf(Color.WHITE)
      progressBackgroundTintList = android.content.res.ColorStateList.valueOf(0x55FFFFFF)
      thumbTintList = android.content.res.ColorStateList.valueOf(Color.WHITE)
      setPadding(0, dp(14f), 0, dp(6f))
      setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
        override fun onProgressChanged(bar: SeekBar, value: Int, fromUser: Boolean) {
          if (fromUser) showTimes(value.toLong(), bar.max.toLong())
        }
        override fun onStartTrackingTouch(bar: SeekBar) {
          dragging = true
        }
        override fun onStopTrackingTouch(bar: SeekBar) {
          dragging = false
          MediaCommands.send("seek", bar.progress.toLong())
        }
      })
    }
    column.addView(seek, LinearLayout.LayoutParams(-1, -2))
    val times = FrameLayout(this)
    elapsed = label(12f, 0.7f)
    remaining = label(12f, 0.7f)
    times.addView(elapsed, FrameLayout.LayoutParams(-2, -2, Gravity.START))
    times.addView(remaining, FrameLayout.LayoutParams(-2, -2, Gravity.END))
    column.addView(times, LinearLayout.LayoutParams(-1, -2))

    val controls = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
    }
    fun control(kind: String, size: Float, description: String, command: String): LockControl =
      LockControl(this, kind).apply {
        contentDescription = description
        isClickable = true
        setOnClickListener { MediaCommands.send(command) }
        controls.addView(this, LinearLayout.LayoutParams(dp(size), dp(size)).apply { marginStart = dp(14f); marginEnd = dp(14f) })
      }
    control("previous", 64f, "Précédent", "previous")
    toggle = control("toggle", 84f, "Lecture ou pause", "toggle")
    control("next", 64f, "Suivant", "next")
    column.addView(controls, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10f) })

    column.addView(View(this), LinearLayout.LayoutParams(1, 0, 1f))
    column.addView(label(13f, 0.6f).apply {
      text = "⌃\\nGlisser vers le haut pour déverrouiller"
      isSingleLine = false
      maxLines = 2
      gravity = Gravity.CENTER
    }, LinearLayout.LayoutParams(-1, -2))

    // Glisser vers le haut n'importe où (hors curseur et commandes) : déverrouiller.
    root.setOnTouchListener { _, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> downY = event.y
        MotionEvent.ACTION_UP -> if (downY - event.y > dp(110f)) unlock()
      }
      true
    }
    return root
  }

  private fun unlock() {
    if (!locked()) {
      finish()
      return
    }
    if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(KeyguardManager::class.java).requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
        override fun onDismissSucceeded() = finish()
      })
    } else {
      finish()
    }
  }

  @Deprecated("Bouton retour : même effet que glisser vers le haut")
  override fun onBackPressed() = unlock()

  override fun onResume() {
    super.onResume()
    MediaService.addListener(listener)
    render()
    main.post(tick)
  }

  override fun onPause() {
    MediaService.removeListener(listener)
    main.removeCallbacks(tick)
    super.onPause()
  }

  override fun onDestroy() {
    try {
      unregisterReceiver(screen)
    } catch (e: Exception) {
    }
    super.onDestroy()
  }

  private fun render() {
    val (info, _) = MediaService.current() ?: run {
      // Plus rien à lire (morceau fermé, appli quittée) : place à l'écran verrouillé normal.
      finish()
      return
    }
    title.text = info.title
    artist.text = info.artist
    if (shownCover !== info.cover) {
      shownCover = info.cover
      val art = info.cover
      if (art != null) {
        cover.background = null
        cover.imageTintList = null
        cover.scaleType = ImageView.ScaleType.CENTER_CROP
        cover.setPadding(0, 0, 0, 0)
        cover.setImageBitmap(art)
        backdrop.background = null
        backdrop.setImageBitmap(art)
      } else {
        // Morceau sans pochette : dégradé bleu de l'appli et note de musique, plutôt qu'un carré vide.
        cover.background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(0xFF3AA8FF.toInt(), 0xFF1F3B8F.toInt()))
        cover.scaleType = ImageView.ScaleType.FIT_CENTER
        cover.setPadding(side / 3, side / 3, side / 3, side / 3)
        val note = resources.getIdentifier("ic_stat_music", "drawable", packageName)
        if (note != 0) cover.setImageResource(note) else cover.setImageDrawable(null)
        cover.imageTintList = android.content.res.ColorStateList.valueOf(Color.WHITE)
        backdrop.setImageDrawable(null)
        backdrop.background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xFF1A3A8A.toInt(), 0xFF050B1E.toInt()))
      }
    }
    toggle.playing = info.playing
    // Comme sur iPhone : pochette un peu en retrait pendant la pause.
    val scale = if (info.playing) 1f else 0.86f
    cover.animate().scaleX(scale).scaleY(scale).setDuration(320).start()
    seek.max = info.durationMs.coerceAtLeast(1).toInt()
    refreshProgress()
  }

  private fun refreshProgress() {
    if (dragging) return
    val (info, at) = MediaService.current() ?: return
    val position = (info.positionMs + if (info.playing) SystemClock.elapsedRealtime() - at else 0L).coerceIn(0L, info.durationMs.coerceAtLeast(0L))
    seek.progress = position.toInt()
    showTimes(position, info.durationMs)
  }

  private fun clock(ms: Long): String {
    val s = (ms / 1000).coerceAtLeast(0)
    return (s / 60).toString() + ":" + (s % 60).toString().padStart(2, '0')
  }

  private fun showTimes(position: Long, duration: Long) {
    elapsed.text = clock(position)
    remaining.text = "-" + clock(duration - position)
  }
}
`,
);

// 4. Icônes : icône adaptative dont le premier plan contient l'image entière dans la zone
// visible (sinon le lanceur la rogne et elle paraît grossie), fond = même image floutée.
const res = path.join(root, "res");
const iconSrc = path.resolve("src-tauri/icons/android");
for (const dir of fs.readdirSync(iconSrc)) {
  const out = path.join(res, dir);
  fs.mkdirSync(out, { recursive: true });
  for (const file of fs.readdirSync(path.join(iconSrc, dir))) {
    fs.copyFileSync(path.join(iconSrc, dir, file), path.join(out, file));
  }
}
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_bg" />
    <foreground android:drawable="@mipmap/ic_launcher_fg" />
</adaptive-icon>
`;
const anydpiDirs = fs.readdirSync(res).filter((d) => d.startsWith("mipmap-anydpi"));
if (!anydpiDirs.includes("mipmap-anydpi-v26")) anydpiDirs.push("mipmap-anydpi-v26");
for (const dir of anydpiDirs) {
  fs.mkdirSync(path.join(res, dir), { recursive: true });
  for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
    fs.writeFileSync(path.join(res, dir, name), adaptive);
  }
}
// Icônes au choix (scripts/render-icons.mjs) : calques adaptatifs et icône classique.
const variantsSrc = path.resolve("src-tauri/icons/android-variants");
for (const dir of fs.readdirSync(variantsSrc)) {
  const out = path.join(res, dir);
  fs.mkdirSync(out, { recursive: true });
  for (const file of fs.readdirSync(path.join(variantsSrc, dir))) {
    fs.copyFileSync(path.join(variantsSrc, dir, file), path.join(out, file));
  }
}
for (const id of iconVariants.filter((v) => v !== "origine")) {
  fs.writeFileSync(
    path.join(res, "mipmap-anydpi-v26", `ic_alt_${id}.xml`),
    `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_alt_${id}_bg" />
    <foreground android:drawable="@mipmap/ic_alt_${id}_fg" />
</adaptive-icon>
`,
  );
}
fs.mkdirSync(path.join(res, "xml"), { recursive: true });
fs.writeFileSync(
  path.join(res, "xml", "update_paths.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="updates" path="updates/" />
    <external-files-path name="downloads" path="Download/" />
</paths>
`,
);
fs.writeFileSync(
  path.join(res, "xml", "share_paths.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="partages" path="." />
</paths>
`,
);
fs.mkdirSync(path.join(res, "drawable"), { recursive: true });
fs.writeFileSync(
  path.join(res, "drawable", "ic_stat_music.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF"
        android:pathData="M12,3v10.55c-0.59,-0.34 -1.27,-0.55 -2,-0.55 -2.21,0 -4,1.79 -4,4s1.79,4 4,4 4,-1.79 4,-4V7h4V3h-6z" />
</vector>
`,
);

// Téléchargement sur téléphone : Python 3.11 (Chaquopy 17.2.0, MIT ; 3.11 est la dernière
// version offerte pour les quatre types de processeurs, armv7 compris) et yt-dlp.
const androidDir = path.resolve("src-tauri/gen/android");
const rootGradlePath = path.join(androidDir, "build.gradle.kts");
let rootGradle = fs.readFileSync(rootGradlePath, "utf8");
if (!rootGradle.includes("com.chaquo.python")) {
  const patched = rootGradle.replace(/(classpath\("com\.android\.tools\.build:gradle:[^"]+"\))/, '$1\n        classpath("com.chaquo.python:gradle:17.2.0")');
  if (patched === rootGradle) {
    console.error("build.gradle.kts : déclaration du plugin Android introuvable (Chaquopy non ajouté).");
    process.exit(1);
  }
  fs.writeFileSync(rootGradlePath, patched);
}
const appGradlePath = path.join(androidDir, "app", "build.gradle.kts");
let appGradle = fs.readFileSync(appGradlePath, "utf8");
if (!appGradle.includes("com.chaquo.python")) {
  const patched = appGradle.replace(/(id\("rust"\))/, '$1\n    id("com.chaquo.python")');
  if (patched === appGradle) {
    console.error("app/build.gradle.kts : bloc plugins introuvable (Chaquopy non ajouté).");
    process.exit(1);
  }
  appGradle = `${patched}
chaquopy {
    defaultConfig {
        version = "3.11"
        // Pas de Python sur la machine de compilation : les sources partent telles quelles.
        pyc {
            src = false
        }
    }
}
`;
  fs.writeFileSync(appGradlePath, appGradle);
}
// Appelé seulement depuis Rust (JNI) : sans cette règle, l'optimiseur de la version publiée
// (R8) retire ses méthodes, qui semblent inutilisées.
fs.writeFileSync(
  path.join(androidDir, "app", "proguard-ytdlp.pro"),
  `-keep class ${pkg}.YtDlpBridge { *; }
`,
);
const pythonDir = path.join(root, "python");
fs.mkdirSync(pythonDir, { recursive: true });
fs.copyFileSync(path.resolve("src-tauri/android/python/mp_ytdlp.py"), path.join(pythonDir, "mp_ytdlp.py"));
fs.writeFileSync(
  path.join(kotlinDir, "YtDlpBridge.kt"),
  `package ${pkg}

import android.content.Context
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform

/**
 * Téléchargement sur téléphone : appelé par Rust (JNI, src-tauri/src/fetch/android.rs), fait
 * tourner yt-dlp dans Python (Chaquopy) par notre module mp_ytdlp.py. Les erreurs reviennent
 * en texte (« ERREUR:… ») plutôt qu'en exceptions, plus simples à traverser par JNI.
 */
object YtDlpBridge {
  @Volatile private var context: Context? = null

  fun init(ctx: Context) {
    context = ctx.applicationContext
  }

  private fun module(): PyObject {
    val ctx = context ?: throw IllegalStateException("Appli pas encore prête")
    synchronized(this) {
      if (!Python.isStarted()) Python.start(AndroidPlatform(ctx))
    }
    return Python.getInstance().getModule("mp_ytdlp")
  }

  private fun text(block: () -> String): String =
    try {
      block()
    } catch (e: Throwable) {
      "ERREUR:" + (e.message ?: e.toString())
    }

  @JvmStatic
  fun search(zip: String, query: String): String = text { module().callAttr("search", zip, query).toString() }

  @JvmStatic
  fun download(zip: String, url: String, dir: String): String = text { module().callAttr("download", zip, url, dir).toString() }

  @JvmStatic
  fun progress(): Double =
    try {
      module().callAttr("progress").toDouble()
    } catch (e: Throwable) {
      -1.0
    }

  @JvmStatic
  fun cancel() {
    try {
      module().callAttr("cancel")
    } catch (e: Throwable) {
    }
  }
}
`,
);

console.log(
  `Android : manifeste, activité, service de lecture et icônes complétés (paquet ${pkg}, ${anydpiDirs.join(", ")})`,
);
