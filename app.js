/**
 * Naam Jaap - Optimized for Battery Life
 */

// The voice server that speaks a custom naam (voice-server/README.md). Paste its
// address after `npx wrangler deploy`, without a slash at the end. Empty: the
// Make voice button says the voice isn't available yet.
const VOICE_SERVER = 'https://naam-jaap-voice.ishandabhi631.workers.dev';
// Record your own: the longest take, and the WAV's rate (mono 16-bit — 8 s
// stays well under the 500 KB a custom sound may be).
const REC_MAX_MS = 8000;
const REC_RATE = 22050;
// Look sheet: how many photo wallpapers ship in assets/wallpapers/ (1.webp…, thumb-1.webp…)
const WALLPAPERS = 11;
// settings.wallpaper for the user's own photo (kept in localStorage, naamjaap_wp_own)
const OWN_WP = -1;
// What's new: shown once to people who updated into this release, never to a
// fresh install. A new id (and new rows in showWhatsNew) for the next release.
const WHATS_NEW_ID = '3.4-look-wallpapers-voice';

class App {
    constructor() {
        this.settings = { naam: 'राम', interval: 10, vibration: true, dark: false, duration: 5, customInterval: false, popupStyle: 'whisper', batterySaver: false, sound: true, volume: 100, malaStyle: 'simple', wallpaper: 0 };
        // Auto start: reminders on and off by themselves every day — minutes after midnight
        // `set`: hours chosen by the user at least once — until then nothing runs on defaults
        this.settings.schedule = { on: false, start: 6 * 60, end: 22 * 60, set: false };
        // styles are treatments now, not positions — every popup sits at the top
        this.POPUP_STYLES = ['whisper', 'veil', 'ember', 'aurora', 'notify'];
        this.running = false;
        /** real due time reported by the service (ms epoch), null until asked */
        this.nextAlarmAt = null;
        this.isNative = false;
        this.OverlayReminder = null;
        // History tracking
        this.history = {
            totalChants: 0,
            weeklyData: [0, 0, 0, 0, 0, 0, 0], // Mon-Sun
            recentActivity: [] // [{naam, timestamp}]
        };
        // Streak tracking
        this.streak = {
            currentStreak: 0,
            lastJaapDate: null
        };
        // Custom naam — soundSource: 'ai' (made by Make voice, soundVoice says whose)
        // or 'mp3' (uploaded)
        this.customNaam = null; // {naam, soundBase64, soundSource, soundVoice}
        // Battery optimization: Debounce timers
        this._saveTimeout = null;
        this._historySaveTimeout = null;
        this._visibilityTimeout = null;
        // A fresh install has no saved settings. Read before anything this launch
        // saves; anyone who already has settings is an existing user and never
        // sees the welcome flow.
        this.isFirstRun = !localStorage.getItem('naamjaap') && !localStorage.getItem('naamjaap_welcomed');
        if (!this.isFirstRun) localStorage.setItem('naamjaap_welcomed', '1');
        this.load();
    }

    async init() {
        this.isNative = window.Capacitor?.isNativePlatform?.() || false;
        if (this.isNative) {
            this.OverlayReminder = window.Capacitor?.Plugins?.OverlayReminder;
            this.Haptics = window.Capacitor?.Plugins?.Haptics;
            this.Share = window.Capacitor?.Plugins?.Share;
            this.InAppUpdate = window.Capacitor?.Plugins?.InAppUpdate;
        }

        this.cache();
        this.bind();
        this.bindPress();
        this.initSegThumbs();
        this.initNavThumb();
        this.initNaamThumb();

        // Check if was running before app closed
        await this.checkRunningStatus();

        this.apply();
        await this.checkPerm();
        await this.syncJapDays();
        this.updateStreakUI();

        // the opening (splash.js) says when it's done: the holo mala has landed
        // and the name is up. A short beat, then Home shows under it and the
        // opening flies its mala and name into the header.
        const handoff = () => {
            document.getElementById('app').classList.add('show');
            this.fitHomeHero();   // now Home can be measured
            // Home's sections rise in as the cover lifts
            this.homePage.classList.add('enter');
            setTimeout(() => this.homePage.classList.remove('enter'), 700);
            if (window.splashHandoff) window.splashHandoff();
            else {
                const loading = document.getElementById('loading');
                loading?.classList.add('hide');
                setTimeout(() => loading?.remove(), 600);
            }
            // the intro covers Home on a first install — that open doesn't count
            if (!this.isFirstRun) this.showNewTag();

            // first install: the intro and the tour; Start does the asking
            if (this.isFirstRun) {
                this.markWhatsNewSeen();   // everything is new to them — the tour covers it
                this.openIntro();
                this.checkForUpdate();
                return;
            }

            // No permission dialogs on launch — Start asks for what it needs. The
            // one thing shown unasked: if the phone stopped reminders since last
            // time (they're already running again), how to keep that from recurring.
            setTimeout(() => this.maybeShowKeepGuide(), 900);
            // …then, once after an update, what's new (waits if that guide is up)
            setTimeout(() => this.maybeShowWhatsNew(), 1600);

            // Check for app updates after UI is visible
            this.checkForUpdate();
        };
        (window.splashDone || Promise.resolve()).then(() => setTimeout(handoff, 200));
    }

    cache() {
        this.homePage = document.getElementById('homePage');
        this.counterPage = document.getElementById('counterPage');
        this.menuPage = document.getElementById('menuPage');
        this.historyPage = document.getElementById('historyPage');
        this.currentNaam = document.getElementById('currentNaam');
        this.naamGrid = document.getElementById('naamGrid');
        this.intervalRow = document.getElementById('intervalRow');
        this.intervalCustomBtn = document.getElementById('intervalCustomBtn');
        this.intervalRoll = document.getElementById('intervalRoll');
        this.intervalPer = document.getElementById('intervalPer');
        this.customInterval = document.getElementById('customInterval');
        this.customMinutes = document.getElementById('customMinutes');
        this.actionBtn = document.getElementById('actionBtn');
        this.settingsBtn = document.getElementById('settingsBtn');
        this.settingsPanel = document.getElementById('settingsPanel');
        this.settingsBackdrop = document.getElementById('settingsBackdrop');
        this.closeSettings = document.getElementById('closeSettings');
        this.vibToggle = document.getElementById('vibToggle');
        this.themeBtn = document.getElementById('themeBtn');
        this.batterySaverToggle = document.getElementById('batterySaverToggle');
        this.soundToggle = document.getElementById('soundToggle');
        this.soundPreviewRow = document.getElementById('soundPreviewRow');
        this.previewSoundBtn = document.getElementById('previewSoundBtn');
        this.volumeSlider = document.getElementById('volumeSlider');
        this.volumeVal = document.getElementById('volumeVal');
        this.durationRow = document.getElementById('durationRow');
        this.testBtn = document.getElementById('testBtn');
        this.permInfo = document.getElementById('permInfo');
        this.popup = document.getElementById('popup');
        this.popupNaam = document.getElementById('popupNaam');
        const stageEl = document.getElementById('stage');
        this.stage = stageEl ? new PopupStage(stageEl) : null;
        stageEl?.addEventListener('click', () => this.hidePopup());
        this.navBtns = document.querySelectorAll('.nav-btn');

        // Preload naam audio files (lazy — metadata only until needed)
        this.naamAudio = {};
        const naamSoundMap = { 'राम': 'ram', 'कृष्ण': 'krishna', 'राधा': 'radha', 'शिव': 'shiv', 'सांब सदाशिव': 'saamba_sadashiv', 'वाहेगुरु': 'waheguru', 'राधा वल्लभ श्री हरिवंश': 'radha_vallabh' };
        for (const [naam, file] of Object.entries(naamSoundMap)) {
            const audio = new Audio(`sounds/${file}.mp3`);
            audio.preload = 'none';
            audio.volume = 1.0;
            this.naamAudio[naam] = audio;
        }
        // Load custom naam from storage
        this.loadCustomNaam();

        // Cache counter DOM refs for performance
        this._cNum = document.getElementById('counterNumber');
        this._cMala = document.getElementById('counterMalaText');
        this._cSession = document.getElementById('counterSession');
        this._cMalas = document.getElementById('counterMalas');
        this._cBtn = document.getElementById('counterTapBtn');
        this._cArea = document.querySelector('.counter-area');
        this._cFloat = document.getElementById('floatNaam');
        // the Counter's look lives in one slot (mala.js CounterStage): Mala, Ring, and whatever comes next
        const malaScene = document.getElementById('malaScene');
        this.malaExperience = malaScene && window.CounterStage ? new window.CounterStage(malaScene) : null;

        // the two tiles under Start: Remind every, Auto start
        this.intervalTileVal = document.getElementById('intervalTileVal');
        this.intervalSheet = document.getElementById('intervalSheet');
        this.dayPlanSect = document.getElementById('dayPlan');
        this.dayPlanToggle = document.getElementById('dayPlanToggle');
        this.dayPlanHours = document.getElementById('dayPlanHours');
        this.dayPlanSheet = document.getElementById('dayPlanSheet');
        this.dayWheel = null;      // built the first time the sheet opens
    }

    bind() {
        // Nav
        this.navBtns.forEach(btn => btn.addEventListener('click', () => this.switchPage(btn.dataset.page)));

        // Home fits one screen — again whenever the screen's size changes
        // (rotation, split screen, the keyboard) or the fonts arrive
        addEventListener('resize', () => {
            cancelAnimationFrame(this._fitRaf);
            this._fitRaf = requestAnimationFrame(() => this.fitHomeHero());
        });
        document.fonts?.ready.then(() => this.fitHomeHero());

        // Settings panel
        this.settingsBtn.addEventListener('click', () => this.openSettings());
        document.querySelector('.settings-scroll')
            ?.addEventListener('scroll', () => this.updateScrollHint(), { passive: true });
        this.settingsBackdrop.addEventListener('click', () => this.closeSettingsPanel());
        this.closeSettings.addEventListener('click', () => this.closeSettingsPanel());

        // Remind every: the tile opens the intervals
        document.getElementById('intervalTile')?.addEventListener('click', () => this.openIntervalSheet());
        document.getElementById('intervalBackdrop')?.addEventListener('click', () => this.closeIntervalSheet());
        document.getElementById('closeInterval')?.addEventListener('click', () => this.closeIntervalSheet());

        // Auto start: the tile opens the hours; its switch turns them on and off as they are
        this.dayPlanSect?.addEventListener('click', e => {
            this.seenNewTag();
            if (!e.target.closest('.toggle')) this.openDayPlan();
        });
        // the tile's width follows the phone's (and is 0 till Home shows), and
        // Mukta may land after the first fit: fit the hours again each time
        if (this.dayPlanHours && typeof ResizeObserver !== 'undefined') {
            new ResizeObserver(() => this.fitDayHours()).observe(this.dayPlanHours);
        }
        document.fonts?.ready.then(() => this.fitDayHours());
        this.dayPlanSect?.addEventListener('keydown', e => {
            if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('.toggle')) {
                e.preventDefault();
                this.openDayPlan();
            }
        });
        // switching on opens the hours first — it never starts on times nobody chose;
        // switching off is one tap
        this.dayPlanToggle?.addEventListener('change', e => {
            this.tick();
            if (e.target.checked) {
                e.target.checked = false;      // on once Turn on is pressed in the sheet
                this.openDayPlan();
                return;
            }
            const { start, end } = this.settings.schedule;
            this.saveDayPlan(false, start, end);
        });
        document.getElementById('dayPlanBackdrop')?.addEventListener('click', () => this.closeDayPlan());
        document.getElementById('closeDayPlan')?.addEventListener('click', () => this.closeDayPlan());
        document.getElementById('dayPlanSave')?.addEventListener('click', () => {
            const { start, end } = this._dayDraft || this.settings.schedule;
            this.saveDayPlan(true, start, end, true);
        });
        document.getElementById('dayPlanOff')?.addEventListener('click', () => {
            const { start, end } = this.settings.schedule;
            this.saveDayPlan(false, start, end, true);
        });
        // Starts / Stops: which time the wheel is setting
        this.dayPlanSheet?.querySelectorAll('.day-time').forEach(b => b.addEventListener('click', () => {
            this.tick();
            this.pickDayEdge(b.dataset.edge);
        }));

        // Home controls
        this.naamGrid.querySelectorAll('.naam-btn').forEach(btn => btn.addEventListener('click', () => this.selectNaam(btn)));
        this.intervalBtns().forEach(p => p.addEventListener('click', () => this.selectInterval(p)));
        this.customMinutes.addEventListener('input', () => this.markCustomDirty());
        this.customMinutes.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); this.customMinutes.blur(); this.applyIntervalDraft(); }
        });
        document.getElementById('intervalApplyBtn')?.addEventListener('click', () => this.applyIntervalDraft());
        document.getElementById('cmMinus')?.addEventListener('click', () => this.stepCustom(-1));
        document.getElementById('cmPlus')?.addEventListener('click', () => this.stepCustom(1));
        this.actionBtn.addEventListener('click', () => this.toggle());

        // Counter page
        this._cBtn?.addEventListener('click', (e) => this.counterTap(e));
        document.getElementById('counterResetBtn')?.addEventListener('click', () => this.counterReset());
        // the Counter's look: the header button opens the style sheet
        document.getElementById('counterStyleBtn')?.addEventListener('click', () => { this.vib(); this.openStyleSheet(); });
        const closeStyle = () => document.getElementById('styleSheet')?.classList.remove('show');
        document.getElementById('styleBackdrop')?.addEventListener('click', closeStyle);
        document.getElementById('closeStyle')?.addEventListener('click', closeStyle);
        // Counter naam dropdown — tap the naam card to toggle
        document.getElementById('counterNaamCard')?.addEventListener('click', () => this.toggleCounterDropdown());
        document.getElementById('counterDropdown')?.querySelectorAll('.dd-item:not(.dd-add)').forEach(btn => {
            btn.addEventListener('click', (e) => { e.stopPropagation(); this.selectCounterNaam(btn); });
        });
        // + Custom button in counter dropdown
        document.getElementById('counterAddCustom')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setCounterDropdown(false);
            this.showCustomNaamModal();
        });
        // Close dropdown when tapping outside
        document.addEventListener('click', (e) => {
            const wrap = document.getElementById('counterNaamWrap');
            if (wrap && !wrap.contains(e.target)) this.setCounterDropdown(false);
        });

        // Settings controls
        this.vibToggle.addEventListener('change', e => { this.settings.vibration = e.target.checked; if (e.target.checked) this.tick(); this.save(); });
        this.setupMalaGlint();
        this.setupHoloMala();
        // the moon opens the Look sheet: Light / Dark, and the wallpapers
        this.themeBtn?.addEventListener('click', () => { this.tick(); this.openLook(); });
        document.getElementById('lookBackdrop')?.addEventListener('click', () => this.closeLook());
        document.getElementById('closeLook')?.addEventListener('click', () => this.closeLook());
        document.querySelectorAll('#lookMode .seg-btn').forEach(b => b.addEventListener('click', () => {
            const dark = b.dataset.mode === 'dark';
            // Light can't sit under a wallpaper (they're all night photos): back to Plain.
            // The pill glides across first; the whole-app repaint waits until it has.
            this.setLook({ dark, wallpaper: dark ? this.settings.wallpaper : 0 }, { afterGlide: true });
        }));
        document.querySelectorAll('#wpGrid .wp-tile').forEach(b => b.addEventListener('click', () => {
            const wallpaper = +b.dataset.wp;
            // a wallpaper wears the dark theme; Plain keeps whichever theme they had
            this.setLook({ dark: wallpaper ? true : this.settings.dark, wallpaper }, b);
        }));
        // their own photo: wear it if they have one, else (or if it's already on) pick one
        const own = document.getElementById('wpOwn');
        own?.addEventListener('click', () => {
            if (this.ownWallpaper() && this.settings.wallpaper !== OWN_WP) {
                this.setLook({ dark: true, wallpaper: OWN_WP }, own);
                return;
            }
            this.tick();
            document.getElementById('wpOwnFile')?.click();
        });
        document.getElementById('wpOwnFile')?.addEventListener('change', e => {
            const file = e.target.files?.[0];
            e.target.value = '';   // the same photo can be picked again later
            if (file) this.setOwnWallpaper(file);
        });
        this.batterySaverToggle?.addEventListener('change', e => {
            this.tick();
            this.settings.batterySaver = e.target.checked;
            this.applyBatterySaver();
            this.save();
            if (e.target.checked) this.toast('Battery saver चालू — animations कम', 'battery');
        });
        this.soundToggle?.addEventListener('change', e => { this.tick(); this.settings.sound = e.target.checked; this.applySoundSetting(); this.save(); this.updateNative(); });
        this.previewSoundBtn?.addEventListener('click', () => this.previewNaamSound());
        // the % beside "Volume" follows the thumb; save + let them hear it once they let go
        // while the thumb is held the % turns ink, and lingers a beat after
        const volRow = this.volumeSlider?.closest('.vol-row');
        const hold = () => { clearTimeout(this._volHeldT); volRow?.classList.add('dragging'); };
        const release = () => {
            clearTimeout(this._volHeldT);
            this._volHeldT = setTimeout(() => volRow?.classList.remove('dragging'), 700);
        };
        this.volumeSlider?.addEventListener('pointerdown', hold);
        this.volumeSlider?.addEventListener('pointerup', release);
        this.volumeSlider?.addEventListener('pointercancel', release);
        this.volumeSlider?.addEventListener('input', e => {
            hold();
            this.settings.volume = parseInt(e.target.value) || 100;
            this.applyVolume();
        });
        this.volumeSlider?.addEventListener('change', async () => {
            release();
            this.save();
            await this.syncVolumeNative();
            this.previewNaamSound(true);
        });
        this.durationRow.querySelectorAll('.seg-btn').forEach(p => p.addEventListener('click', () => this.selectDuration(p)));

        // Popup style selection
        document.getElementById('popupStyleRow')?.querySelectorAll('.seg-btn').forEach(btn => {
            btn.addEventListener('click', () => this.selectPopupStyle(btn));
        });

        // Tapping the naam on Home (or its "Change naam" pill) opens all the naams
        const heroCardEl = document.getElementById('heroCard');
        heroCardEl?.addEventListener('click', () => this.openNaamSheet());
        heroCardEl?.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.openNaamSheet();
            }
        });
        document.getElementById('naamBackdrop')?.addEventListener('click', () => this.closeNaamSheet());
        document.getElementById('closeNaamSheet')?.addEventListener('click', () => this.closeNaamSheet());

        // History: Week / Month / All time
        document.querySelectorAll('#histRange .seg-btn').forEach(b => b.addEventListener('click', () => {
            if (b.dataset.range === this.histRange) return;
            document.querySelectorAll('#histRange .seg-btn').forEach(x => x.classList.toggle('active', x === b));
            this.histRange = b.dataset.range;
            this.trendSel = null;   // the new span starts on its latest point
            this.tick();
            this.renderWeek(true);
        }));

        // Insights sheet (History header button)
        document.getElementById('calendarBtn')?.addEventListener('click', () => {
            this.vib();
            this.showInsights();
        });
        document.getElementById('insightsBackdrop')?.addEventListener('click', () => {
            document.getElementById('insightsModal')?.classList.remove('show');
        });
        document.getElementById('closeInsights')?.addEventListener('click', () => {
            document.getElementById('insightsModal')?.classList.remove('show');
        });
        document.getElementById('shareProgressBtn')?.addEventListener('click', () => this.shareProgress());

        this.testBtn.addEventListener('click', () => { this.vib(); this.testReminder(); });

        // Popup
        this.popup.addEventListener('click', () => this.hidePopup(), { passive: true });

        // Custom Naam modal
        document.getElementById('addCustomNaamBtn')?.addEventListener('click', () => { this.vib(); this.showCustomNaamModal(); });
        document.getElementById('customNaamBackdrop')?.addEventListener('click', () => this.hideCustomNaamModal());
        document.getElementById('closeCustomNaam')?.addEventListener('click', () => this.hideCustomNaamModal());
        document.getElementById('filePickBtn')?.addEventListener('click', () => document.getElementById('customNaamSound')?.click());
        document.getElementById('customNaamSound')?.addEventListener('change', (e) => this.onCustomSoundSelected(e));
        document.getElementById('makeVoiceBtn')?.addEventListener('click', () => this.makeVoice());
        document.getElementById('recordBtn')?.addEventListener('click', () => this.toggleRecording());
        document.querySelectorAll('#voicePick .seg-btn').forEach(b => b.addEventListener('click', () => this.pickVoice(b.dataset.voice)));
        document.getElementById('voicePlayBtn')?.addEventListener('click', () => this.toggleVoicePreview());
        document.getElementById('voiceRedoBtn')?.addEventListener('click', () => this.redoVoice());
        document.getElementById('customNaamInput')?.addEventListener('input', () => this.onCustomNaamTyped());
        document.getElementById('saveCustomNaam')?.addEventListener('click', () => this.saveCustomNaam());
        document.getElementById('deleteCustomNaam')?.addEventListener('click', () => this.deleteCustomNaam());

        // Resume - check real status (throttled to avoid battery drain)
        document.addEventListener('visibilitychange', () => {
            // never leave a 1s ticker running in the background
            if (document.visibilityState !== 'visible') this.stopCountdown();
            if (document.visibilityState === 'visible') {
                // Throttle: only check if not checked recently
                if (this._visibilityTimeout) return;
                this._visibilityTimeout = setTimeout(async () => {
                    await this.checkRunningStatus();
                    await this.checkPerm();
                    this.updateStatus();
                    this.updateBtn();
                    // back from a keep-alive step's settings screen? tick it
                    this.keepReturned();
                    // back from Android settings mid-setup? tick off what's now allowed
                    if (document.getElementById('setupSheet')?.classList.contains('show')) this.renderSetupSheet();
                    if (this._resumeStart) this.continueStart();   // …or mid-Start?
                    this.maybeShowKeepGuide();
                    this.syncJapDays().then(() => this.updateStreakUI());
                    this._visibilityTimeout = null;
                }, 300);
            }
        });

        // Menu buttons - WhatsApp
        document.getElementById('whatsappBtn')?.addEventListener('click', () => {
            this.vib();
            window.open('https://wa.me/917972781735?text=नमस्ते! मुझे Naam Jaap app के बारे में बात करनी है।', '_blank');
        });

        // Menu buttons - Feedback
        document.getElementById('feedbackBtn')?.addEventListener('click', e => {
            this.vib();
            this.showFeedbackModal(e.currentTarget);
        });

        // Feedback Modal controls
        document.getElementById('feedbackBackdrop')?.addEventListener('click', () => this.hideFeedbackModal());
        document.getElementById('closeFeedback')?.addEventListener('click', () => this.hideFeedbackModal());
        this.initFeedbackForm();

        // Onboarding Modal controls
        // "Later" means they've decided not to start now — stop waiting on it
        const notNow = () => { this._resumeStart = null; this.hideOnboarding(); };
        document.getElementById('onboardingBackdrop')?.addEventListener('click', notNow);
        document.getElementById('skipOnboarding')?.addEventListener('click', notNow);
        document.getElementById('grantPermBtn')?.addEventListener('click', async () => {
            this.hideOnboarding();
            this.watchForGrant();   // fallback, if they leave Settings some other way
            await this.requestPerm();   // back from Settings, state refreshed
            if (this._resumeStart) this.continueStart();   // Start carries on by itself
        });
        // no overlay permission wanted — start with the Notification style instead
        document.getElementById('useNotifyBtn')?.addEventListener('click', () => {
            this.hideOnboarding();
            this._resumeStart = null;
            this.useNotifyStyle();
            this.start();
        });

        // About button
        document.getElementById('aboutBtn')?.addEventListener('click', e => {
            this.vib();
            this.openInfoPop('aboutModal', e.currentTarget);
        });

        const closeAbout = () => document.getElementById('aboutModal')?.classList.remove('show');
        document.getElementById('aboutBackdrop')?.addEventListener('click', closeAbout);
        document.getElementById('closeAbout')?.addEventListener('click', closeAbout);

        // Rate us (Menu) and the Rate sheet do the same: Play's rating sheet, else the Play Store
        document.getElementById('rateBtn')?.addEventListener('click', () => { this.vib(); this.rateNow(); });
        document.getElementById('rateNow')?.addEventListener('click', () => { this.closeRateSheet(); this.rateNow(); });
        document.getElementById('rateLater')?.addEventListener('click', () => this.closeRateSheet());
        document.getElementById('closeRate')?.addEventListener('click', () => this.closeRateSheet());
        document.getElementById('rateBackdrop')?.addEventListener('click', () => this.closeRateSheet());

        // Share button - native share sheet
        document.getElementById('shareBtn')?.addEventListener('click', async () => {
            this.vib();
            const shareText = '🙏 भगवान का नाम याद दिलाने वाला App!\n\nहर पल भगवान को याद रखें - Naam Jap Reminder App डाउनलोड करें:\nhttps://play.google.com/store/apps/details?id=com.naamjaap.app';

            // Use Capacitor Share plugin for native Android share sheet
            if (this.isNative && this.Share) {
                try {
                    await this.Share.share({
                        title: 'Naam Jap Reminder',
                        text: shareText,
                        dialogTitle: 'Share Naam Jap Reminder'
                    });
                } catch (e) {
                    // User cancelled - that's fine
                    console.log('Share cancelled', e);
                }
            } else if (navigator.share) {
                // Web fallback
                try {
                    await navigator.share({
                        title: 'Naam Jap Reminder',
                        text: shareText,
                        url: 'https://play.google.com/store/apps/details?id=com.naamjaap.app'
                    });
                } catch (e) {
                    if (e.name !== 'AbortError') {
                        this.toast('शेयर नहीं हो पाया', 'alert');
                    }
                }
            }
        });

        // Privacy Policy and Terms of Use
        for (const [btn, modal, closers] of [
            ['privacyBtn', 'privacyModal', ['privacyBackdrop', 'privacyX', 'closePrivacy']],
            ['termsBtn', 'termsModal', ['termsBackdrop', 'termsX', 'closeTerms']]]) {
            document.getElementById(btn)?.addEventListener('click', e => {
                this.vib();
                this.openInfoPop(modal, e.currentTarget);
            });
            closers.forEach(id => document.getElementById(id)?.addEventListener('click', () => {
                document.getElementById(modal)?.classList.remove('show');
            }));
        }

        // Troubleshoot → the keep-alive guide made for this phone's brand
        document.getElementById('keepFixBtn')?.addEventListener('click', e => {
            this.vib();
            this.showKeepGuide(false, e.currentTarget);
        });

        // Keep-alive guide
        const closeKeep = () => document.getElementById('keepModal')?.classList.remove('show');
        document.getElementById('keepBackdrop')?.addEventListener('click', closeKeep);
        document.getElementById('keepClose')?.addEventListener('click', closeKeep);
        document.getElementById('keepLater')?.addEventListener('click', () => { this.vib(); closeKeep(); });
        document.getElementById('keepDone')?.addEventListener('click', () => {
            this.vib();
            closeKeep();
            this.toast('Thank you', 'check');
        });
        // detection got the phone wrong: pick the brand by hand
        document.getElementById('keepMore')?.addEventListener('click', () => {
            this.vib();
            document.getElementById('brandModal')?.classList.add('show');
        });
        document.getElementById('keepSteps')?.addEventListener('click', async e => {
            const btn = e.target.closest('[data-act]');
            if (!btn) return;
            const act = btn.dataset.act;
            this.vib();
            if (act === 'battery') {
                await this.requestBatteryOptimization();
                await this.checkPerm();
                this.renderKeepSteps();
            } else if (act === 'open') {
                this.openKeepStep(btn.dataset.step);
            } else if (act === 'lock') {
                // nothing to open — the lock is a gesture in Recents
                this.markKeepDone(btn.dataset.step);
                this.haptic('success');
                this.renderKeepSteps();
            }
        });

        // Brand picker: only for when detection got the phone wrong. The pick is
        // remembered and the guide redraws with that brand's steps.
        const closeBrand = () => document.getElementById('brandModal')?.classList.remove('show');
        document.getElementById('brandBackdrop')?.addEventListener('click', closeBrand);
        document.getElementById('closeBrand')?.addEventListener('click', closeBrand);
        document.getElementById('brandGrid')?.addEventListener('click', e => {
            const btn = e.target.closest('.brand-btn');
            if (!btn) return;
            this.vib();
            const pick = btn.dataset.brand;
            try {
                if (pick === 'auto') localStorage.removeItem('naamjaap_keep_brand');
                else localStorage.setItem('naamjaap_keep_brand', pick);
            } catch (err) { }
            closeBrand();
            this.renderKeepSteps();
            this.updateKeepRow();
        });
    }

    /**
     * One press language for everything tappable. :active is unreliable in the
     * Android WebView — Chrome waits to see whether a touch becomes a scroll, so
     * the press shows late, and a quick tap can skip it entirely; buttons felt
     * dead. Here the press lands on pointerdown, a scroll (pointercancel) or a
     * drag off the element lets go, and even the quickest tap shows the squish
     * for ~100ms. The CSS does the rest: .pressed sinks fast, .released springs.
     */
    bindPress() {
        const SEL = 'button, label.toggle, .row:not(.static), .hero-card, .remind-tile';
        const MIN_MS = 100;
        let cur = null;
        let x0 = 0, y0 = 0;

        const release = () => {
            const el = cur;
            cur = null;
            if (!el) return;
            const wait = Math.max(0, MIN_MS - (performance.now() - el._pressAt));
            setTimeout(() => {
                if (cur === el) return;   // pressed again meanwhile
                el.classList.remove('pressed');
                el.classList.add('released');
                clearTimeout(el._releaseT);
                el._releaseT = setTimeout(() => el.classList.remove('released'), 600);
            }, wait);
        };

        // focus rings only for keyboard / d-pad (see :focus-visible in styles.css)
        const root = document.documentElement;
        document.addEventListener('keydown', e => {
            if (/^(Tab|Arrow|Enter$| $)/.test(e.key)) root.classList.add('kbd');
        });

        document.addEventListener('pointerdown', e => {
            root.classList.remove('kbd');
            if (e.button > 0) return;
            const el = e.target.closest(SEL);
            // the mala keeps its own bead physics
            if (!el || el.disabled || el.classList.contains('mala-core')) return;
            if (cur && cur !== el) release();
            cur = el;
            x0 = e.clientX; y0 = e.clientY;
            el._pressAt = performance.now();
            clearTimeout(el._releaseT);
            el.classList.remove('released');
            el.classList.add('pressed');
        }, { passive: true });
        document.addEventListener('pointermove', e => {
            if (cur && Math.hypot(e.clientX - x0, e.clientY - y0) > 14) release();
        }, { passive: true });
        document.addEventListener('pointerup', release, { passive: true });
        document.addEventListener('pointercancel', release, { passive: true });
    }

    /**
     * Segmented controls get one selection pill that slides between options,
     * instead of the highlight blinking from one button to the next. It follows
     * the .active class wherever that's set, and re-measures on resize (a hidden
     * control measures 0 until its sheet opens).
     */
    initSegThumbs() {
        if (typeof ResizeObserver === 'undefined') return;   // old WebView: plain highlight stays
        document.querySelectorAll('.seg').forEach(seg => {
            const thumb = document.createElement('span');
            thumb.className = 'seg-thumb';
            thumb.setAttribute('aria-hidden', 'true');
            seg.prepend(thumb);
            seg.classList.add('has-thumb');

            const place = animate => {
                const a = seg.querySelector('.seg-btn.active');
                if (!a || !a.offsetWidth) { thumb.style.opacity = '0'; return; }
                if (!animate) thumb.style.transition = 'none';
                thumb.style.opacity = '1';
                thumb.style.width = a.offsetWidth + 'px';
                thumb.style.transform = `translateX(${a.offsetLeft}px)`;
                if (!animate) { void thumb.offsetWidth; thumb.style.transition = ''; }
            };

            let last = null;
            new MutationObserver(() => {
                // only a change of selection moves it — not every press/release class
                const a = seg.querySelector('.seg-btn.active');
                if (a !== last) { last = a; place(true); }
            }).observe(seg, { subtree: true, attributes: true, attributeFilter: ['class'] });
            const ro = new ResizeObserver(() => place(false));
            ro.observe(seg);
            seg.querySelectorAll('.seg-btn').forEach(b => ro.observe(b));
            last = seg.querySelector('.seg-btn.active');
            place(false);
            document.fonts?.ready.then(() => place(false));
        });
    }

    /**
     * The picked naam's black pill glides to the next pick — across the row,
     * down a row, stretching into the full-width tile — like the tab bar and
     * the interval control, instead of one tile blinking off as another lights.
     * The tiles' white faces sit beneath it (::before in CSS) and their text
     * above it. It follows .active wherever that's set, the custom tile too.
     */
    initNaamThumb() {
        const grid = this.naamGrid;
        if (!grid || typeof ResizeObserver === 'undefined') return;   // old WebView: tiles fill as before
        const thumb = document.createElement('span');
        thumb.className = 'naam-thumb';
        thumb.setAttribute('aria-hidden', 'true');
        grid.prepend(thumb);
        grid.classList.add('has-thumb');

        const place = animate => {
            const a = grid.querySelector('.naam-btn.active');
            if (!a || !a.offsetWidth) { thumb.style.opacity = '0'; return; }
            if (!animate) thumb.style.transition = 'none';
            thumb.style.opacity = '1';
            thumb.style.width = a.offsetWidth + 'px';
            thumb.style.height = a.offsetHeight + 'px';
            thumb.style.transform = `translate(${a.offsetLeft}px, ${a.offsetTop}px)`;
            if (!animate) { void thumb.offsetWidth; thumb.style.transition = ''; }
        };

        // A new pick can refit Home (fitHomeHero), resizing the tiles mid-glide;
        // while gliding, a resize retargets the pill instead of snapping it there.
        let last = null, glideUntil = 0;
        new MutationObserver(() => {
            const a = grid.querySelector('.naam-btn.active');
            // the pill sinks with its tile when the picked naam is pressed again
            thumb.classList.toggle('sunk', !!a?.classList.contains('pressed'));
            if (a !== last) {
                if (last) glideUntil = performance.now() + 500;
                place(!!last);
                last = a;
            }
        }).observe(grid, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
        new ResizeObserver(() => place(performance.now() < glideUntil)).observe(grid);
        last = grid.querySelector('.naam-btn.active');
        place(false);
        document.fonts?.ready.then(() => place(false));
    }

    /**
     * The tab bar's highlight slides from tab to tab, like the interval
     * control's, instead of one pill fading out while another fades in. Its
     * two edges move on a small stagger — the leading edge first — so it
     * stretches toward the new tab and then settles, rather than gliding as a
     * rigid block.
     */
    initNavThumb() {
        const nav = document.querySelector('.nav');
        if (!nav || typeof ResizeObserver === 'undefined') return;   // old WebView: per-tab pill stays
        const thumb = document.createElement('span');
        thumb.className = 'nav-thumb';
        thumb.setAttribute('aria-hidden', 'true');
        nav.prepend(thumb);
        nav.classList.add('has-thumb');

        let lastLeft = null;
        const place = animate => {
            const ic = nav.querySelector('.nav-btn.active');   // the whole tab: icon and label
            if (!ic || !nav.offsetWidth) return;
            const n = nav.getBoundingClientRect();
            const r = ic.getBoundingClientRect();
            const left = r.left - n.left;
            const snap = !animate || lastLeft === null;
            if (snap) {
                thumb.style.transition = 'none';
            } else {
                // delays follow the CSS order: left, right, scale
                thumb.style.transition = '';
                thumb.style.transitionDelay = left > lastLeft ? '80ms, 0ms, 0ms' : '0ms, 80ms, 0ms';
            }
            thumb.style.top = (r.top - n.top) + 'px';
            thumb.style.height = r.height + 'px';
            thumb.style.left = left + 'px';
            thumb.style.right = (n.right - r.right) + 'px';
            if (snap) { void thumb.offsetWidth; thumb.style.transition = ''; }
            lastLeft = left;
        };

        let last = nav.querySelector('.nav-btn.active');
        new MutationObserver(() => {
            const a = nav.querySelector('.nav-btn.active');
            if (a !== last) { last = a; place(true); }
        }).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
        new ResizeObserver(() => place(false)).observe(nav);
        place(false);
    }

    // Feedback Modal
    /**
     * Opens an info pop-up (a centred .modal.pop card) growing out of `from`,
     * the row that was tapped; with no row it grows from the middle.
     */
    openInfoPop(id, from) {
        const modal = document.getElementById(id);
        const card = modal?.querySelector('.modal-content');
        if (!modal || !card) return;
        const r = from?.getBoundingClientRect?.();
        card.style.setProperty('--ox', r ? `${Math.round(r.left + r.width / 2 - innerWidth / 2)}px` : '0px');
        card.style.setProperty('--oy', r ? `${Math.round(r.top + r.height / 2 - innerHeight / 2)}px` : '0px');
        card.scrollTop = 0;
        modal.classList.add('show');
    }

    showFeedbackModal(from) {
        document.getElementById('feedbackText').value = '';
        this.openInfoPop('feedbackModal', from);
    }

    hideFeedbackModal() {
        document.getElementById('feedbackModal')?.classList.remove('show');
    }

    /* ============ KEEP-ALIVE GUIDE ============
       Phones that kill background apps each hide the fix in their own settings.
       The guide detects the brand and lists only that brand’s steps, each with
       a button to its exact screen. Shown unasked only when the phone actually
       broke reminders (getStatus → wasBroken), at most once a week; from
       Settings → Troubleshoot anytime. */

    maybeShowKeepGuide() {
        if (!this._keepGuidePending || this.isFirstRun) return;
        // never on top of the first-run intro, the tour or another sheet — try again next resume
        if (this._tour || document.getElementById('intro')?.classList.contains('show')) return;
        if (document.querySelector('.modal.show')) return;
        this._keepGuidePending = false;
        let last = 0;
        try { last = +localStorage.getItem('naamjaap_keep_guide_at') || 0; } catch (e) { }
        if (Date.now() - last < 7 * 864e5) return;
        try { localStorage.setItem('naamjaap_keep_guide_at', String(Date.now())); } catch (e) { }
        this.showKeepGuide(true);
    }

    /** @param killed the phone stopped reminders — lead with that */
    async showKeepGuide(killed = false, from = null) {
        if (!this.isNative || !this.OverlayReminder) {
            this.toast('This works only in the phone app', 'phone');
            return;
        }
        await this.loadKeepInfo();
        await this.checkPerm();
        document.getElementById('keepWarn')?.classList.toggle('hide', !killed);
        this.renderKeepSteps();
        this.openInfoPop('keepModal', from);
    }

    /** The phone's maker, asked of Android once. */
    async loadKeepInfo() {
        if (this._keepInfo) return this._keepInfo;
        try { this._keepInfo = await this.OverlayReminder.getBrandInfo(); } catch (e) { this._keepInfo = {}; }
        return this._keepInfo;
    }

    /** The detected phone, or the brand picked by hand when detection was wrong. */
    keepPhone() {
        let pick = null;
        try { pick = localStorage.getItem('naamjaap_keep_brand'); } catch (e) { }
        if (pick) return { manufacturer: pick, brand: pick, picked: true };
        return this._keepInfo || {};
    }

    /** Which maker's settings the phone has. Brands sharing an OS share steps. */
    keepFamily(phone) {
        const m = `${phone.manufacturer || ''} ${phone.brand || ''}`.toLowerCase();
        const is = (...names) => names.some(n => m.includes(n));
        if (is('xiaomi', 'redmi', 'poco')) return 'xiaomi';
        if (is('samsung')) return 'samsung';
        if (is('oneplus', 'oppo', 'realme')) return 'oppo';
        if (is('vivo', 'iqoo')) return 'vivo';
        if (is('huawei', 'honor')) return 'huawei';
        if (is('tecno', 'infinix', 'itel')) return 'transsion';
        if (is('asus')) return 'asus';
        if (is('nokia', 'hmd')) return 'nokia';
        return 'stock';
    }

    /** The name people know their phone by: Redmi, not Xiaomi. */
    keepBrandName(phone) {
        const m = `${phone.manufacturer || ''} ${phone.brand || ''}`.toLowerCase();
        const names = [['poco', 'POCO'], ['redmi', 'Redmi'], ['xiaomi', 'Xiaomi'], ['samsung', 'Samsung'],
            ['oneplus', 'OnePlus'], ['realme', 'Realme'], ['oppo', 'Oppo'], ['iqoo', 'iQOO'], ['vivo', 'Vivo'],
            ['honor', 'Honor'], ['huawei', 'Huawei'], ['infinix', 'Infinix'], ['tecno', 'Tecno'], ['itel', 'itel'],
            ['asus', 'Asus'], ['nokia', 'Nokia'], ['hmd', 'Nokia'], ['motorola', 'Motorola'], ['google', 'Pixel'],
            ['lenovo', 'Lenovo'], ['sony', 'Sony']];
        const hit = names.find(([k]) => m.includes(k));
        if (hit) return hit[1];
        const raw = (phone.manufacturer || '').trim();
        return raw && raw !== 'other' ? raw.charAt(0).toUpperCase() + raw.slice(1) : '';
    }

    /**
     * This phone's steps, in its own OS's current words (checked Nov 2026
     * against HyperOS, One UI 8, ColorOS 15, OriginOS, MagicOS 9 and HiOS/XOS).
     * `id` is both the saved tick and the screen the plugin's openKeepStep()
     * opens; `find` is what to search Settings for if that screen isn't there.
     * The basic permissions are asked at Start, so only a missing battery
     * allowance shows up here (Start can go ahead without it).
     */
    keepSteps(phone) {
        const done = this.keepDoneMap();
        const open = (id, t, s, find) => ({ id, t, s, find, act: 'open', btn: 'Open' });
        const lock = s => ({ id: 'lock', t: 'Lock the app', s, act: 'lock', btn: 'Done', art: true });
        const byFamily = {
            xiaomi: [
                open('mi_autostart', 'Turn on Autostart', 'Switch Naam Jap ON', 'Autostart'),
                open('mi_battery', 'Battery: No restrictions', 'Choose "No restrictions" for Naam Jap', 'Battery saver'),
                open('mi_popup', 'Allow pop-ups', 'Set "Display pop-up windows while running in background" and "Show on Lock screen" to Allow', 'Other permissions'),
                lock('In Recent apps, long-press the Naam Jap card → Lock')
            ],
            samsung: [
                open('ss_never_sleep', 'Add to Never sleeping apps', 'Tap + → choose Naam Jap → Add', 'Never sleeping apps'),
                lock('In Recent apps, tap the Naam Jap icon → "Keep open"')
            ],
            oppo: [
                open('op_autolaunch', 'Turn on Auto launch', 'Switch Naam Jap ON', 'Auto launch'),
                open('op_battery', 'Let it run in the background', 'Battery usage → turn ON "Allow background activity" and "Allow foreground activity"', 'Battery usage'),
                lock('In Recent apps, tap ⋮ on the Naam Jap card, or long-press it → Lock')
            ],
            vivo: [
                open('vv_bgpower', 'Background power: Allow', 'Allow Naam Jap "High background power usage"', 'Background power'),
                open('vv_autostart', 'Turn on Autostart', 'Switch Naam Jap ON', 'Autostart'),
                lock('In Recent apps, pull the Naam Jap card down → Lock')
            ],
            huawei: [
                open('hw_launch', 'App launch: Manage manually', 'Naam Jap → turn "Manage automatically" OFF → turn all three switches ON', 'App launch'),
                lock('In Recent apps, pull the Naam Jap card down → Lock')
            ],
            transsion: [
                open('tr_autostart', 'Turn on Auto-start', 'Let Naam Jap run in the background', 'Auto-start'),
                lock('In Recent apps, tap the lock on the Naam Jap card')
            ],
            asus: [open('as_autostart', 'Turn on Auto-start', 'Switch Naam Jap ON', 'Auto-start')],
            nokia: [open('nk_duraspeed', 'Get past DuraSpeed', 'Allow Naam Jap, or turn DuraSpeed OFF', 'DuraSpeed')],
            stock: []
        };
        const steps = (byFamily[this.keepFamily(phone)] || [])
            .map(s => ({ ...s, done: !!done[s.id], fb: !!done[s.id]?.fb }));
        if (!this.batteryOptimized) {
            steps.unshift({ id: 'battery', t: 'Allow in Battery', s: "So your phone doesn't put the app to sleep", act: 'battery', btn: 'Allow', done: false });
        }
        return steps;
    }

    /** Ticks: which steps were done, and whether its screen fell back to App info. */
    keepDoneMap() {
        try { return JSON.parse(localStorage.getItem('naamjaap_keep_done')) || {}; } catch (e) { return {}; }
    }

    markKeepDone(id, fb = false) {
        if (!id) return;
        const d = this.keepDoneMap();
        d[id] = { at: Date.now(), fb };
        try { localStorage.setItem('naamjaap_keep_done', JSON.stringify(d)); } catch (e) { }
    }

    /** Opens a step's screen. Its tick lands when the user comes back (keepReturned). */
    async openKeepStep(id) {
        if (!id || !this.OverlayReminder) return;
        try {
            const r = await this.OverlayReminder.openKeepStep({ step: id });
            if (r?.opened) this._keepOpened = { id, fb: !!r.fallback };
            else this.toast("Couldn't open Settings. Please open it yourself.", 'alert');
        } catch (e) {
            this.toast("Couldn't open Settings. Please open it yourself.", 'alert');
        }
    }

    /** Back from a step's settings screen: tick it, light up the next one. */
    keepReturned() {
        const o = this._keepOpened;
        if (!o) return;
        this._keepOpened = null;
        this.markKeepDone(o.id, o.fb);
        this.renderKeepSteps();
        this.updateKeepRow();
    }

    renderKeepSteps() {
        const list = document.getElementById('keepSteps');
        if (!list) return;
        const phone = this.keepPhone();
        const name = this.keepBrandName(phone);
        const steps = this.keepSteps(phone);
        const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

        const intro = document.getElementById('keepIntro');
        if (intro) {
            intro.textContent = steps.length
                ? `${name ? `${name} phones close` : 'Your phone closes'} apps running in the background. Do ${steps.length === 1 ? 'this 1 thing' : `these ${steps.length} things`} and reminders won't stop.`
                : `Nothing extra needed${name ? ` on ${name}` : ''}. Reminders will keep running.`;
        }
        const more = document.getElementById('keepMore');
        if (more) more.textContent = name ? `Not a ${name}? Pick your phone` : 'Pick your phone';

        const next = steps.findIndex(s => !s.done);
        list.innerHTML = steps.map((s, i) => {
            const button = s.done
                ? (s.act === 'open' ? `<button class="keep-act again" data-act="open" data-step="${s.id}">Open again</button>` : '')
                : `<button class="keep-act" data-act="${s.act}" data-step="${s.id}">${esc(s.btn)}</button>`;
            const hint = s.done && s.fb && s.find
                ? `<span class="keep-hint">Not there? Search Settings for "${esc(s.find)}"</span>` : '';
            // the lock has no screen to open: a small Recents card shows the gesture
            const art = s.art && !s.done
                ? '<span class="keep-art" aria-hidden="true"><i></i><i><svg class="ic"><use href="#i-lock" /></svg></i></span>' : '';
            return `
            <li class="keep-step${s.done ? ' done' : ''}${i === next ? ' next' : ''}">
                <b class="keep-num">${s.done ? '<svg class="ic"><use href="#i-check" /></svg>' : i + 1}</b>
                <span class="keep-body">
                    <span class="keep-t">${esc(s.t)}</span>
                    <span class="keep-s">${esc(s.s)}</span>
                    ${hint}
                </span>
                ${art}${button}
            </li>`;
        }).join('');
    }

    /** The Troubleshoot row says what's left for this phone at a glance. */
    async updateKeepRow() {
        const sub = document.getElementById('keepFixSub');
        if (!sub || !this.isNative || !this.OverlayReminder) return;
        await this.loadKeepInfo();
        const phone = this.keepPhone();
        const steps = this.keepSteps(phone);
        const left = steps.filter(s => !s.done).length;
        // short on purpose: the row was too noisy with the brand in it
        sub.textContent = !left ? 'सब ठीक है' : `${left} ${left === 1 ? 'step' : 'steps'} बाकी`;
        document.getElementById('keepFixBtn')?.classList.toggle('attn', left > 0);
    }

    initFeedbackForm() {
        const form = document.getElementById('feedbackForm');
        if (!form) return;

        form.addEventListener('submit', async (e) => {
            e.preventDefault();

            const feedbackText = document.getElementById('feedbackText')?.value?.trim();
            if (!feedbackText) {
                this.toast('Please write something first', 'alert');
                return;
            }

            // Required — without it there's no way to reply. It has to be a number
            // we can actually call: 10 digits, or up to 13 with a country code (+91 …)
            const phoneEl = document.getElementById('feedbackPhone');
            const phone = phoneEl?.value?.trim() || '';
            const digits = phone.replace(/\D/g, '');
            if (!phone) {
                this.toast('Add your number so we can reply', 'alert');
                phoneEl?.focus();
                return;
            }
            if (digits.length < 10 || digits.length > 13) {
                this.toast('Please enter a valid number', 'alert');
                phoneEl?.focus();
                return;
            }

            const submitBtn = form.querySelector('button[type="submit"]');
            const originalText = submitBtn.innerHTML;
            submitBtn.innerHTML = 'Sending…';
            submitBtn.disabled = true;

            // Sent as plain form fields, not JSON: JSON makes the WebView ask the
            // server first (a CORS preflight), and formsubmit took ~15 s to answer
            // that alone. And never wait forever: after 30 s, say so and let
            // them try again.
            const abort = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = abort ? setTimeout(() => abort.abort(), 30000) : 0;
            try {
                const response = await fetch('https://formsubmit.co/ajax/ishandabhi631@gmail.com', {
                    method: 'POST',
                    headers: { 'Accept': 'application/json' },
                    body: new URLSearchParams({
                        message: feedbackText,
                        phone,
                        _subject: 'Naam Jap Reminder - User Feedback',
                        _captcha: 'false'
                    }),
                    signal: abort?.signal
                });
                if (!response.ok) throw new Error('Failed');
                // formsubmit answers 200 with success "false" when it refuses one
                const data = await response.json().catch(() => ({}));
                if (String(data.success) === 'false') throw new Error(data.message || 'Refused');
                this.toast('Thank you, we got your message', 'check');
                this.hideFeedbackModal();
            } catch (error) {
                this.toast(error?.name === 'AbortError'
                    ? 'Network is slow. Please try again.'
                    : "Couldn't send. Please try again.", 'alert');
            } finally {
                clearTimeout(timer);
                submitBtn.innerHTML = originalText;
                submitBtn.disabled = false;
            }
        });
    }

    // Onboarding Modal
    showOnboarding() {
        document.getElementById('onboardingModal')?.classList.add('show');
    }

    hideOnboarding() {
        document.getElementById('onboardingModal')?.classList.remove('show');
        localStorage.setItem('naamjaap_onboarded', 'true');
    }

    /* ============ FIRST RUN — first install only ============
       One page that says what Naam Jap is, then a tour of the real screens:
       the page dims, one thing stays lit, a card beside it explains it. Nothing
       is asked and nothing starts here — the tour ends on Start, and Start asks
       for what it needs (the setup sheet below). */

    openIntro() {
        const el = document.getElementById('intro');
        if (!el) { this.openTour(); return; }
        const naam = document.getElementById('introNaam');
        if (naam) naam.textContent = this.settings.naam;
        el.classList.add('show');
        el.setAttribute('aria-hidden', 'false');
        const leave = tour => {
            this.vib();
            el.classList.remove('show');
            el.setAttribute('aria-hidden', 'true');
            if (tour) setTimeout(() => this.openTour(), 380);
            else this.finishFirstRun();
        };
        document.getElementById('introNext').onclick = () => leave(true);
        document.getElementById('introSkip').onclick = () => leave(false);
    }

    /**
     * One thing per step, each a real control on the real screen. Only the naam
     * step is live — picking a naam, or adding your own, is the point of it; the
     * rest are shown, not tried. Steps whose control isn't on screen (Auto start
     * on phones that can't plan days) drop out.
     */
    tourSteps() {
        return [
            { sel: '#heroCard', live: true, title: 'Choose your naam',
              body: 'नाम पर tap करें — सारे नाम खुलेंगे, जो चाहिए उसे चुनें। आपका मंत्र सूची में नहीं? सबसे नीचे "Add your own" पर tap करके लिखें — अपनी आवाज़ में भी।' },
            { sel: '#intervalTile', title: 'Remind every',
              body: 'कितनी देर में नाम याद आए — tap करके बदलें, 1 मिनट से।' },
            { sel: '#dayPlan', title: 'Auto start',
              body: 'समय चुनें — हर दिन reminders अपने आप शुरू और बंद।' },
            { sel: '#settingsBtn', title: 'Settings',
              body: 'आवाज़, vibration और popup कैसा दिखे — सब यहाँ।' },
            { sel: '.nav-btn[data-page="counter"]', title: 'Counter',
              body: 'माला पर जाप गिनें — हर tap एक मनका।' },
            { sel: '.nav-btn[data-page="history"]', title: 'History',
              body: 'आपकी streak, आज के जाप और बीते दिन।' },
            { sel: '#actionBtn', title: 'You’re ready', next: 'Done',
              body: 'जब मन हो, Start दबाएँ। पहली बार 2 छोटे steps पूछेगा।' },
        ].filter(s => document.querySelector(s.sel)?.getClientRects().length);
    }

    openTour() {
        if (document.querySelector('.page.active')?.id !== 'homePage') this.switchPage('home');
        this._tour = this.tourSteps();
        this._tourAt = 0;
        if (!this._tour.length) { this.finishFirstRun(); return; }
        ['coachBlock', 'coachSpot', 'coachCard'].forEach(id => document.getElementById(id)?.classList.remove('hide', 'out'));
        document.getElementById('coachNext').onclick = () => this.tourGo(1);
        document.getElementById('coachBack').onclick = () => this.tourGo(-1);
        document.getElementById('coachSkip').onclick = () => this.closeTour();
        // the light follows its target while the page scrolls or resizes
        this._tourPlace = () => {
            if (!this._tourRaf) this._tourRaf = requestAnimationFrame(() => { this._tourRaf = 0; this.placeTour(); });
        };
        addEventListener('scroll', this._tourPlace, true);
        addEventListener('resize', this._tourPlace);
        this.showTourStep();
    }

    tourGo(dir) {
        this.vib();
        const n = this._tourAt + dir;
        if (n < 0) return;
        if (n >= this._tour.length) { this.closeTour(); return; }
        this._tourAt = n;
        this.showTourStep();
    }

    showTourStep() {
        const step = this._tour[this._tourAt];
        const last = this._tourAt === this._tour.length - 1;
        document.getElementById('coachTitle').textContent = step.title;
        document.getElementById('coachBody').textContent = step.body;
        document.getElementById('coachProgress').innerHTML = this._tour
            .map((_, i) => `<i class="${i <= this._tourAt ? 'on' : ''}"></i>`).join('');
        document.getElementById('coachBack').classList.toggle('off', this._tourAt === 0);
        document.getElementById('coachSkip').classList.toggle('off', last);
        document.getElementById('coachNext').textContent = step.next || 'Next';
        const card = document.getElementById('coachCard');
        card.classList.remove('swap');
        void card.offsetWidth;
        card.classList.add('swap');

        // bring it to the middle (the tab bar is already in view), then let the
        // light glide there and follow it while the page settles
        const el = document.querySelector(step.sel);
        if (el && !el.closest('.nav')) {
            el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }
        const spot = document.getElementById('coachSpot');
        spot.classList.add('gliding');
        clearTimeout(this._tourGlide);
        this._tourGlide = setTimeout(() => spot.classList.remove('gliding'), 650);
        const until = performance.now() + 750;
        const follow = () => { this.placeTour(); if (this._tour && performance.now() < until) requestAnimationFrame(follow); };
        follow();
    }

    placeTour() {
        const step = this._tour?.[this._tourAt];
        const el = step && document.querySelector(step.sel);
        if (!el) return;
        const spot = document.getElementById('coachSpot');
        const card = document.getElementById('coachCard');
        const block = document.getElementById('coachBlock');
        const r = el.getBoundingClientRect();
        const pad = 8;
        const L = r.left - pad, T = r.top - pad, W = r.width + pad * 2, H = r.height + pad * 2;
        const radius = Math.min((parseFloat(getComputedStyle(el).borderTopLeftRadius) || 14) + pad, H / 2);
        Object.assign(spot.style, { left: `${L}px`, top: `${T}px`, width: `${W}px`, height: `${H}px`, borderRadius: `${radius}px` });
        // taps reach the page only through the light, and only on the live step
        block.style.clipPath = step.live
            ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${L}px ${T}px, ${L + W}px ${T}px, ${L + W}px ${T + H}px, ${L}px ${T + H}px, ${L}px ${T}px)`
            : 'none';
        // the card under the light when it fits, over it when it doesn't
        const gap = 14, ch = card.offsetHeight;
        const below = T + H + gap;
        card.style.top = `${below + ch <= innerHeight - 12 ? below : Math.max(12, T - gap - ch)}px`;
    }

    closeTour() {
        removeEventListener('scroll', this._tourPlace, true);
        removeEventListener('resize', this._tourPlace);
        this._tour = null;
        const parts = ['coachBlock', 'coachSpot', 'coachCard'].map(id => document.getElementById(id));
        parts.forEach(p => p?.classList.add('out'));
        setTimeout(() => parts.forEach(p => p?.classList.add('hide')), 260);
        this.vib();
        this.finishFirstRun();
    }

    finishFirstRun() {
        localStorage.setItem('naamjaap_welcomed', '1');
        this.isFirstRun = false;
        this.saveImmediate();
    }

    /* ============ SETUP SHEET — what Start needs ============
       Popups need "Display over other apps", the Notification style needs
       notifications, and both need the battery exemption — without it Vivo /
       Xiaomi-type phones stop reminders within minutes. Start shows only the
       ones still missing, as one checklist, so it's clear how few there are;
       each row ticks off as it's allowed and then Start goes. */

    setupNeeds() {
        const popup = this.settings.popupStyle !== 'notify';
        return { overlay: popup, battery: true, notif: !popup };
    }

    setupDone() {
        return { overlay: !!this.permGranted, battery: !!this.batteryOptimized, notif: !!this.notifGranted };
    }

    /**
     * @param then what the sheet's button does once the list is done — turning
     *   on Auto start's hours; without it, the button starts reminders
     */
    openSetupSheet(then = null) {
        const sheet = document.getElementById('setupSheet');
        if (!sheet) return;
        this._setupThen = then;
        const label = document.querySelector('#setupStart span');
        if (label) label.textContent = then ? 'Turn on Auto start' : 'Start';
        if (!this._setupBound) {
            this._setupBound = true;
            const close = () => sheet.classList.remove('show');
            // Auto start's hours, or reminders now
            const go = () => {
                close();
                const next = this._setupThen;
                this._setupThen = null;
                if (next) next();
                else this.start(true);
            };
            document.getElementById('setupBackdrop')?.addEventListener('click', close);
            document.getElementById('closeSetup')?.addEventListener('click', close);
            sheet.querySelectorAll('.setup-row').forEach(r => r.addEventListener('click', () => this.setupAllow(r.dataset.need)));
            document.getElementById('setupStart')?.addEventListener('click', () => {
                const need = this.setupNeeds(), done = this.setupDone();
                const left = Object.keys(need).find(k => need[k] && !done[k]);
                if (left) {
                    // point at what's left rather than refusing silently
                    this.tick();
                    const row = sheet.querySelector(`.setup-row[data-need="${left}"]`);
                    row?.classList.remove('nudge');
                    void row?.offsetWidth;
                    row?.classList.add('nudge');
                    return;
                }
                go();
            });
            document.getElementById('setupAlt')?.addEventListener('click', () => {
                const alt = document.getElementById('setupAlt').dataset.alt;
                if (alt === 'notify') {
                    // no popups wanted — the Notification style instead, and its own list
                    this.useNotifyStyle();
                    this.renderSetupSheet();
                } else if (alt === 'anyway') {
                    go();
                }
            });
        }
        this.renderSetupSheet();
        sheet.classList.add('show');
    }

    renderSetupSheet() {
        const sheet = document.getElementById('setupSheet');
        if (!sheet) return;
        const need = this.setupNeeds(), done = this.setupDone();
        const rows = Object.keys(need).filter(k => need[k]);
        const left = rows.filter(k => !done[k]);
        sheet.querySelectorAll('.setup-row').forEach(r => {
            const k = r.dataset.need;
            r.classList.toggle('hide', !need[k]);
            r.classList.toggle('done', !!done[k]);
            r.classList.toggle('next', k === left[0]);
            r.querySelector('.setup-state').innerHTML = done[k]
                ? '<svg class="ic"><use href="#i-check" /></svg>' : 'Allow';
        });
        const ready = !left.length;
        document.getElementById('setupTitle').textContent = ready ? 'All set'
            : `${rows.length} quick step${rows.length === 1 ? '' : 's'}`;
        document.getElementById('setupDesc').textContent = ready
            ? 'अब नाम दिन भर याद आएगा' : 'ताकि नाम दिन भर, हर app पर याद आए';
        document.getElementById('setupStart')?.classList.toggle('ready', ready);
        const alt = document.getElementById('setupAlt');
        if (alt) {
            alt.dataset.alt = need.overlay && !done.overlay ? 'notify'
                : left.length === 1 && left[0] === 'battery' ? 'anyway' : '';
            alt.textContent = alt.dataset.alt === 'notify' ? 'Notification से याद दिलाएँ'
                : alt.dataset.alt === 'anyway' ? (this._setupThen ? 'Turn on anyway' : 'Start anyway') : '';
            alt.classList.toggle('hide', !alt.dataset.alt);
        }
    }

    async setupAllow(k) {
        if (this.setupDone()[k]) return;
        this.vib();
        if (k === 'overlay') await this.requestPerm();
        else if (k === 'battery') await this.requestBatteryOptimization();
        else if (k === 'notif') await this.askNotifications(true);
        await this.checkPerm();
        this.renderSetupSheet();
        if (Object.values(this.setupNeeds()).every((n, i) => !n || Object.values(this.setupDone())[i])) this.haptic('success');
    }

    /*
     * Removed: shouldShowOnboarding(). It was never called — permissions are
     * requested at the moment they're needed instead (overlay from start(),
     * battery after the loader hides). Left this note so nobody re-adds a
     * launch-time gate assuming one used to exist.
     */

    /**
     * Ask the service what's actually happening. localStorage only records what
     * we last *intended* — if Android killed the service (which aggressive OEM
     * battery managers do), reminders stop with no signal, and trusting the
     * stored flag makes the UI claim it's still running when it isn't.
     */
    async checkRunningStatus() {
        if (!this.isNative || !this.OverlayReminder) {
            this.running = false;   // web mode: the timer died with the page
            return;
        }

        let believedRunning = false;
        try {
            const saved = localStorage.getItem('naamjaap');
            if (saved) believedRunning = JSON.parse(saved).running || false;
        } catch (e) { }

        try {
            const status = await this.OverlayReminder.getStatus();
            this.running = !!status.running;
            // the real due time, straight from the service. The countdown is
            // meaningless unless it tracks the alarm that will actually fire.
            this.nextAlarmAt = status.nextAlarmTime > 0 ? status.nextAlarmTime : null;
            // the phone had stopped them (force stop, cleanup, overdue alarm) —
            // they're revived already; the guide explains how to stop it recurring
            if (status.wasBroken) this._keepGuidePending = true;

            // we thought it was on and it isn't — say so rather than fail quietly.
            // Stopped on purpose (the daily hours ending, Stop in the notification)
            // clears the native flag and needs no word.
            if (believedRunning && !this.running) {
                this.settings.startedAt = null;
                this.nextAlarmAt = null;
                this.saveImmediate();
                if (status.flaggedRunning !== false) {
                    this.toast('Phone ने reminders रोक दिए — Start दबाएँ', 'alert');
                    console.warn('Reminders died', status);
                }
            } else if (!believedRunning && this.running) {
                // the daily hours started them while the app was closed
                this.saveImmediate();
            }
        } catch (e) {
            // older build without getStatus — fall back to the stored flag
            this.running = believedRunning;
        }
    }

    openSettings() {
        this.vib();
        this.settingsPanel.classList.add('open');
        this.settingsBtn?.classList.add('turned');
        // wait for the sheet to finish sliding up before measuring it
        setTimeout(() => this.updateScrollHint(), 480);
    }

    /** Show the bottom fade only while there's more sheet to scroll to. */
    updateScrollHint() {
        const scroll = document.querySelector('.settings-scroll');
        const sheet = document.querySelector('.settings-content');
        if (!scroll || !sheet) return;
        const more = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 8;
        sheet.classList.toggle('more', more);
    }

    closeSettingsPanel() {
        this.settingsPanel.classList.remove('open');
        this.settingsBtn?.classList.remove('turned');   // gear turns back
    }

    /**
     * Android's back button (MainActivity hands it here). It closes whatever is
     * on top first — the tour steps back, a sheet closes the way its own
     * backdrop would, Settings or the naam list folds away — then a tab other
     * than Home goes back to Home. Only on Home with nothing open does it leave
     * the app. @returns whether back was used up here
     */
    handleBack() {
        if (this._tour) {
            if (this._tourAt > 0) this.tourGo(-1);
            else this.closeTour();
            return true;
        }
        // the topmost open sheet: highest layer, then latest in the page
        const sheets = [...document.querySelectorAll('.modal.show')];
        if (sheets.length) {
            const z = el => parseInt(getComputedStyle(el).zIndex) || 0;
            const top = sheets.reduce((a, b) => (z(b) >= z(a) ? b : a));
            const backdrop = top.querySelector('.modal-backdrop');
            if (backdrop) backdrop.click();
            else top.classList.remove('show');
            return true;
        }
        if (this.settingsPanel?.classList.contains('open')) {
            this.closeSettingsPanel();
            return true;
        }
        const dd = document.getElementById('counterDropdown');
        if (dd && !dd.classList.contains('hide') && !dd.classList.contains('closing')) {
            this.setCounterDropdown(false);
            return true;
        }
        if (document.querySelector('.page.active')?.id !== 'homePage') {
            this.switchPage('home');
            return true;
        }
        return false;
    }

    /**
     * Home fits one screen on any phone: the naam card takes whatever height
     * is left once everything under it — down to the naam grid's + tile — sits just
     * above the tab bar. Never below what the naam and the running countdown
     * need, never above its full size, so a tall phone keeps the big card and
     * a small one shrinks it instead of scrolling. A phone too short even for
     * that gets .tight — the tiles, naam buttons and gaps a step smaller.
     */
    /**
     * Home lays itself out now: the naam takes whatever height is left between
     * the header and the tiles, and Start sits on the tab bar (CSS, HOME:
     * FOCUS). Kept because many places call it after a change; it only clears
     * what the old fit left behind.
     */
    fitHomeHero() {
        const page = this.homePage;
        page?.classList.remove('tight');
        page?.querySelector('.hero-card')?.style.removeProperty('--hero-h');
    }

    switchPage(page) {
        // no buzz on a tab switch: moving between pages isn't an action
        this.navBtns.forEach(b => b.classList.toggle('active', b.dataset.page === page));

        [this.homePage, this.counterPage, this.historyPage, this.menuPage].forEach(p => p.classList.remove('active', 'enter'));

        // Sections rise in one after another. A class rather than a rule on
        // .page.active so it comes off again — otherwise it would fight with
        // per-element animations such as the hero card's ignite.
        const target = { home: this.homePage, counter: this.counterPage, history: this.historyPage, menu: this.menuPage }[page];
        if (target) {
            clearTimeout(this._enterT);
            target.classList.add('enter');
            this._enterT = setTimeout(() => target.classList.remove('enter'), 700);
        }

        if (page === 'home') {
            this.homePage.classList.add('active');
            this.updateStreakUI();   // counter taps elsewhere may have started one
            this.fitHomeHero();
        }
        if (page === 'counter') {
            this.counterPage.classList.add('active');
            this.updateCounterUI();
        }
        if (page === 'history') {
            this.historyPage.classList.add('active');
            this.updateHistoryUI().catch(() => { });
        }
        if (page === 'menu') {
            this.menuPage.classList.add('active');
            this.updateKeepRow();   // Troubleshoot: what's left for this phone
        }
        this.malaExperience?.setActive(page === 'counter');
        this.holoMala?.wake();   // the header's holo mala plays only on Home
    }

    selectNaam(btn) {
        const changed = this.settings.naam !== btn.dataset.naam;
        this.naamGrid.querySelectorAll('.naam-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.settings.naam = btn.dataset.naam;
        this.currentNaam.textContent = this.settings.naam;
        this.popupNaam.textContent = this.settings.naam;
        this.fitNaamSize();
        if (changed) this.swapHeroNaam();
        // a crisp click, not a tick — many phones play TICK as a faint buzz or not at all
        this.vib();
        this.save(); this.updateNative();
        // picked in the sheet: let the pill land, then close it
        if (document.getElementById('naamSheet')?.classList.contains('show')) this.closeNaamSheet(220);
    }

    /** Same settle for the naam in the Counter's chip. */
    swapCounterNaam() {
        const el = document.getElementById('counterNaam');
        if (!el) return;
        el.classList.remove('swap');
        void el.offsetWidth;
        el.classList.add('swap');
    }

    /** The hero naam fades up into place when it changes (see .hero-naam.swap). */
    swapHeroNaam() {
        const el = this.currentNaam;
        if (!el) return;
        el.classList.remove('swap');
        void el.offsetWidth;   // restart the animation on a quick second pick
        el.classList.add('swap');
    }

    /** The usual five on the pill, plus Custom time beneath it. */
    intervalBtns() {
        return [...this.intervalRow.querySelectorAll('.seg-btn'), this.intervalCustomBtn].filter(Boolean);
    }

    /**
     * A pick on the card only previews it — the pill slides, the number rolls —
     * so people can look before they commit. Apply saves (applyIntervalDraft).
     * Custom toggles the stepper; its value is the draft while it's open.
     */
    selectInterval(pill) {
        const val = pill.dataset.val;
        const customOpen = !this.customInterval.classList.contains('hide');
        if (val === 'custom' && customOpen) {
            // second tap closes it again, back to the usual five
            this.customInterval.classList.add('hide');
            this.syncIntervalPicks(this._intervalDraft, false);
        } else if (val === 'custom') {
            this.customInterval.classList.remove('hide');
            this.customMinutes.value = this._intervalDraft ?? this.settings.interval;
            this.syncIntervalPicks(null, true);
            this.markCustomDirty();
        } else {
            this.customInterval.classList.add('hide');
            this._intervalDraft = parseInt(val);
            this.syncIntervalPicks(this._intervalDraft, false);
        }
        this.tick();
        this.renderIntervalBig(true, this._intervalDraft);
    }

    /** Marks the pill option for `m` (none if it isn't one of the five) and Custom. */
    syncIntervalPicks(m, custom) {
        this.intervalBtns().forEach(p => p.classList.toggle('active',
            p.dataset.val === 'custom' ? custom : !custom && parseInt(p.dataset.val) === m));
    }

    /** Saves an interval: the one place settings.interval changes. */
    applyInterval(m, custom) {
        this.settings.interval = m;
        this.settings.customInterval = custom;
        this._intervalDraft = m;
        this.save(); this.updateNative(); this.rearmCountdown(); this.updateStatus();
        this.renderIntervalTile();
    }

    /** Apply: saves what the card shows, then the card goes. */
    applyIntervalDraft() {
        const custom = !this.customInterval.classList.contains('hide');
        let m = this._intervalDraft ?? this.settings.interval;
        if (custom) {
            m = parseInt(this.customMinutes.value);
            if (!(m >= 1 && m <= 120)) {
                this.toast('1 से 120 मिनट के बीच चुनें', 'alert');
                this.customMinutes.value = this.settings.interval;
                this.markCustomDirty();
                return;
            }
        }
        const changed = m !== this.settings.interval || custom !== !!this.settings.customInterval;
        if (changed) {
            this.applyInterval(m, custom);
            this.vib();
            this.toast('हर ' + m + ' मिनट', 'check');
        }
        this.closeIntervalSheet(changed ? 160 : 0);
    }

    /**
     * The popup's big number and what it means in a day. Animated, the number
     * rolls up to a bigger value and down to a smaller one.
     */
    renderIntervalBig(animate, m = this.settings.interval) {
        const roll = this.intervalRoll;
        if (roll) {
            const old = roll.lastElementChild;
            const prev = parseInt(old?.textContent);
            const digits = String(m).length;
            roll.style.minWidth = `calc(${digits}ch - ${(digits * .045).toFixed(3)}em)`;
            const still = !animate || !old || this.settings.batterySaver
                || matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (prev !== m && still) {
                roll.innerHTML = `<span>${m}</span>`;
            } else if (prev !== m) {
                const up = m > prev;
                const next = document.createElement('span');
                next.textContent = m;
                next.style.transform = `translateY(${up ? 100 : -100}%)`;
                next.style.opacity = '0';
                roll.appendChild(next);
                void next.offsetWidth;
                next.style.transform = '';
                next.style.opacity = '';
                old.style.transform = `translateY(${up ? -100 : 100}%)`;
                old.style.opacity = '0';
                setTimeout(() => old.remove(), 460);
            }
        }

        const per = this.intervalPer;
        if (!per) return;
        // a waking day is the number people actually reason about
        const text = `दिन में ~${Math.round((16 * 60) / m)} बार याद आएगा`;
        if (per.textContent === text) return;
        if (!animate) { per.textContent = text; return; }
        per.classList.add('fade');
        clearTimeout(this._perFade);
        this._perFade = setTimeout(() => { per.textContent = text; per.classList.remove('fade'); }, 160);
    }

    /** The Remind every tile: the interval, big. */
    renderIntervalTile() {
        if (this.intervalTileVal) this.intervalTileVal.textContent = this.settings.interval;
        document.getElementById('intervalTile')
            ?.setAttribute('aria-label', `Remind every ${this.settings.interval} minutes — change`);
    }

    openIntervalSheet() {
        this.vib();
        // the card grows out of the tile: start it at the tile's offset from centre
        const tile = document.getElementById('intervalTile')?.getBoundingClientRect();
        const card = this.intervalSheet?.querySelector('.modal-content');
        if (tile && card) {
            card.style.setProperty('--ox', `${Math.round(tile.left + tile.width / 2 - innerWidth / 2)}px`);
            card.style.setProperty('--oy', `${Math.round(tile.top + tile.height / 2 - innerHeight / 2)}px`);
        }
        // every open starts from what's saved — an unapplied pick doesn't linger
        const custom = !!this.settings.customInterval;
        this._intervalDraft = this.settings.interval;
        this.customInterval.classList.toggle('hide', !custom);
        if (custom) { this.customMinutes.value = this.settings.interval; this.markCustomDirty(); }
        this.syncIntervalPicks(this.settings.interval, custom);
        this.renderIntervalBig(false);
        this.intervalSheet?.classList.add('show');
    }

    closeIntervalSheet(after = 0) {
        clearTimeout(this._intervalClose);
        this._intervalClose = setTimeout(() => this.intervalSheet?.classList.remove('show'), after);
    }

    /**
     * Typing alone doesn't apply. Keeps the hint, the stepper limits and the
     * card's big number in sync so the control explains itself.
     */
    markCustomDirty() {
        const raw = parseInt(this.customMinutes.value);
        const val = isNaN(raw) ? null : raw;
        const valid = val !== null && val >= 1 && val <= 120;

        const hint = document.getElementById('customHint');
        const minus = document.getElementById('cmMinus');
        const plus = document.getElementById('cmPlus');

        if (hint) {
            if (!valid) {
                hint.textContent = 'Choose between 1 and 120 minutes';
            } else {
                // a waking day is the number people actually reason about
                const perDay = Math.round((16 * 60) / val);
                const every = val >= 60
                    ? `${Math.floor(val / 60)}h${val % 60 ? ' ' + (val % 60) + 'm' : ''}`
                    : `${val} min`;
                hint.textContent = `Every ${every} — about ${perDay} reminders in a 16-hour day`;
            }
        }

        if (minus) minus.disabled = !valid || val <= 1;
        if (plus) plus.disabled = !valid || val >= 120;

        // while the stepper is open, its value is what Apply will save
        if (valid && !this.customInterval.classList.contains('hide')) {
            this._intervalDraft = val;
            this.renderIntervalBig(true, val);
        }
    }

    /** Stepper. Snaps to multiples of 5 so repeated taps land on round numbers. */
    stepCustom(dir) {
        const cur = parseInt(this.customMinutes.value) || this.settings.interval || 10;
        let next = dir > 0
            ? Math.floor(cur / 5) * 5 + 5
            : Math.ceil(cur / 5) * 5 - 5;
        next = Math.min(120, Math.max(1, next));
        this.customMinutes.value = next;
        this.tick();
        this.markCustomDirty();
    }

    selectDuration(pill) {
        this.durationRow.querySelectorAll('.seg-btn').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        this.settings.duration = parseInt(pill.dataset.val);
        this.tick(); this.save(); this.updateNative();
    }

    /** @param quiet set by code rather than a tap — no buzz, no preview, no asking */
    selectPopupStyle(btn, quiet = false) {
        document.getElementById('popupStyleRow')?.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.settings.popupStyle = btn.dataset.style;
        this.applyPopupStyle();
        this.save();
        this.updateNative();
        if (quiet) return;
        this.tick();
        this.previewPopup(1600);   // show what you just picked
        // the one style that can't work without notifications — ask now, with
        // the reason obvious, rather than failing silently at the first reminder
        if (btn.dataset.style === 'notify') {
            this.askNotifications(true).then(ok => {
                if (!ok) this.toast('Settings → Apps → Naam Jap → Notifications चालू करें', 'bell');
            });
        }
    }

    /**
     * Test Reminder. On a phone this fires the real overlay through the service
     * so you preview the actual thing — the in-app popup is only a stand-in for
     * the browser, and previewing a fake would defeat the point.
     */
    async testReminder() {
        if (this.isNative && this.OverlayReminder) {
            try {
                await this.OverlayReminder.showNow({
                    naam: this.settings.naam,
                    dismiss: this.settings.duration,
                    vibration: this.settings.vibration,
                    sound: this.settings.sound,
                    style: this.settings.popupStyle,
                    preview: true          // a test isn't a jap — keep it out of History
                });
                return;
            } catch (e) {
                console.warn('showNow failed, falling back to in-app preview', e);
            }
        }
        // browser: the in-app stand-in, with sound, also not counted
        this.previewPopup(this.settings.duration * 1000);
        if (this.settings.sound) this.playNaamSound();
    }

    /** Brief in-app preview that doesn't count as a jap. */
    previewPopup(ms) {
        this.presentPopup();
        // the boxless styles take ~2s to finish arriving — don't cut them off
        if (PopupStage.MODES.includes(this.settings.popupStyle)) ms = Math.max(ms, 3000);
        clearTimeout(this._previewTimer);
        this._previewTimer = setTimeout(() => this.hidePopup(), ms);
    }

    /**
     * Shows the reminder in the chosen style: the DOM pill for Whisper, the
     * canvas stage for the three boxless styles.
     */
    presentPopup() {
        if (this.stage && PopupStage.MODES.includes(this.settings.popupStyle)) {
            this.popup.classList.remove('show');
            this.stage.show(this.settings.popupStyle, this.settings.naam);
        } else {
            this.stage?.hide();
            this.popupNaam.textContent = this.settings.naam;
            this.popup.classList.add('show');
        }
    }

    applyPopupStyle() {
        this.popup.classList.remove(...this.POPUP_STYLES);
        this.popup.classList.add(this.settings.popupStyle);
    }

    async toggle() { this.running ? await this.stop() : await this.start(); }

    /** @param confirmed from the setup sheet: its checks are done (or "Start anyway") */
    async start(confirmed = false) {
        // Android's dialogs answer while start() is awaiting — a second tap on
        // Start in that time must not run the whole chain twice
        if (this._starting) return;
        this._starting = true;
        // a shimmer on the button while Android's dialogs are up, so the tap
        // visibly registered even before anything else happens
        this.actionBtn?.classList.add('busy');
        try { await this.startChecked(confirmed); } finally {
            this._starting = false;
            this.actionBtn?.classList.remove('busy');
        }
    }

    /**
     * Anything missing goes to the setup sheet as one checklist, never as a
     * chain of Android dialogs. The only hard requirement is *some* way to show
     * the naam: popups need "Display over other apps", the Notification style
     * needs notifications. Battery is on the list every time until allowed, but
     * the sheet's "Start anyway" still starts — with a warning, and the
     * keep-alive guide later if the phone does stop reminders. Popup users are
     * never asked for notifications.
     */
    async startChecked(confirmed = false) {
        let noBattery = false;
        if (this.isNative && this.OverlayReminder) {
            await this.checkPerm();
            const need = this.setupNeeds(), done = this.setupDone();
            const noWay = (need.overlay && !done.overlay) || (need.notif && !done.notif);
            if (noWay || (!done.battery && !confirmed)) {
                this.openSetupSheet();
                return;
            }
            noBattery = !done.battery;
        }
        this._resumeStart = null;

        if (this.isNative && this.OverlayReminder) {
            try {
                const r = await this.OverlayReminder.startReminders({
                    naam: this.settings.naam,
                    interval: this.settings.interval,
                    dismiss: this.settings.duration,
                    vibration: this.settings.vibration,
                    sound: this.settings.sound,
                    style: this.settings.popupStyle
                });
                if (!r.success) { this.toast('"Display over other apps" चालू करें', 'alert'); return; }
            } catch (e) {
                // nothing was scheduled — don't light the button up as if it were
                console.error(e);
                this.toast('Reminders शुरू नहीं हो पाए — फिर कोशिश करें', 'alert');
                return;
            }
        } else {
            this.startTimer();
        }

        this.running = true;
        // felt the moment it's really on — not on the tap, which may still be
        // waiting on Android's questions
        this.haptic('success');
        this.settings.startedAt = Date.now();   // anchor for the countdown
        this.rearmCountdown();                  // optimistic until the service reports back
        this.updateStatus();
        this.updateBtn();
        this.saveImmediate(); // Critical state - save immediately
        this.igniteHero();
        this.toast(noBattery
            ? 'चालू — पर battery allow नहीं है, phone रोक सकता है'
            : `चालू · हर ${this.settings.interval} मिनट`, noBattery ? 'battery' : 'check');
        // The first scheduled reminder is minutes away, and people were leaving
        // before they ever saw one. Show it once now, a beat after the button
        // lights up. A preview: it doesn't count as a jap.
        setTimeout(() => this.testReminder(), 700);
        // once that preview has gone, maybe ask for a rating
        clearTimeout(this._rateT);
        this._rateT = setTimeout(() => this.maybeAskRating(), 700 + this.settings.duration * 1000 + 2500);
    }

    /* ============ RATING ============
       Asked on Start — never while counting — once the app has been in use for
       two days. "Later" (or closing the sheet) asks again three days on; tapping
       Rate, here or in the Menu, ends the asking for good. Play never tells an
       app whether someone actually rated, so the tap is what counts. */

    rateState() {
        let s = {};
        try { s = JSON.parse(localStorage.getItem('naamjaap_rate')) || {}; } catch (e) { }
        if (!s.firstSeen) {
            s.firstSeen = Date.now();
            this.saveRateState(s);
        }
        return s;
    }

    saveRateState(s) {
        try { localStorage.setItem('naamjaap_rate', JSON.stringify(s)); } catch (e) { }
    }

    maybeAskRating() {
        const DAY = 864e5;
        const s = this.rateState();
        if (s.rated || !this.running) return;
        if (Date.now() - s.firstSeen < 2 * DAY) return;
        // not the same day as What's new — one ask at a time
        if (Date.now() - this.whatsNewSeen().at < DAY) return;
        if (s.nextAt && Date.now() < s.nextAt) return;
        // not over another sheet, the first-run intro or tour, or a reminder still on screen
        if (this._tour || document.querySelector('.modal.show, #intro.show') || this.popup?.classList.contains('show')) return;
        // whatever happens now, the next ask is three days away — Rate makes it never
        this.saveRateState({ ...s, nextAt: Date.now() + 3 * DAY });
        document.getElementById('rateSheet')?.classList.add('show');
    }

    closeRateSheet() {
        document.getElementById('rateSheet')?.classList.remove('show');
    }

    /**
     * Play's own star sheet, over the app. When Play won't show it (it rations
     * how often), the flow ends almost at once — then the store page opens instead.
     */
    async rateNow() {
        this.saveRateState({ ...this.rateState(), rated: true });
        if (this.isNative && this.OverlayReminder?.requestReview) {
            try {
                const r = await this.OverlayReminder.requestReview();
                if (r?.ok && r.ms > 800) return;      // the sheet was up, and they've closed it
            } catch (e) { /* an older native build: the store, below */ }
            try {
                await this.OverlayReminder.openStore();
                return;
            } catch (e) { /* older native build */ }
        }
        window.open('https://play.google.com/store/apps/details?id=com.naamjaap.app', '_blank');
    }

    /**
     * Back from Android's settings with Start still waiting: carry on if it was
     * allowed, otherwise stop waiting (once — never a nag loop).
     */
    continueStart() {
        const waiting = this._resumeStart;
        this._resumeStart = null;
        clearInterval(this._grantPoll);
        if (!waiting || this.running) return;
        if (waiting === 'perm' && !this.permGranted) return;
        this.start();   // goes on to battery and notifications — that's the chain
    }

    /**
     * Fallback for the overlay permission: requestPermission() resolves when
     * Settings closes, but if someone leaves for the home screen instead, check
     * once a second for a few minutes while Start is waiting.
     */
    watchForGrant() {
        clearInterval(this._grantPoll);
        let tries = 0;
        this._grantPoll = setInterval(async () => {
            if (!this._resumeStart || ++tries > 180) { clearInterval(this._grantPoll); return; }
            await this.checkPerm();
            if (this.permGranted) this.continueStart();
        }, 1000);
    }

    /** No popups without the overlay permission — remind with notifications instead. */
    useNotifyStyle() {
        const chip = document.querySelector('#popupStyleRow .seg-btn[data-style="notify"]');
        if (chip) this.selectPopupStyle(chip, true);
        else { this.settings.popupStyle = 'notify'; this.save(); }
    }

    async stop() {
        if (this.isNative && this.OverlayReminder) {
            try { await this.OverlayReminder.stopReminders(); } catch (e) { }
        } else {
            this.stopTimer();
        }

        this.running = false;
        this.settings.startedAt = null;
        this.nextAlarmAt = null;
        this.stopCountdown();
        this.updateStatus();
        this.updateBtn();
        this.vib();
        this.saveImmediate(); // Critical state - save immediately
        this.toast('Reminders बंद', 'stop-fill');
    }

    startTimer() { this.stopTimer(); this.timer = setInterval(() => this.showPopup(), this.settings.interval * 60000); }
    stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }

    /**
     * ms until the next reminder actually fires. Prefers the service's real due
     * time — the old `startedAt` maths was a second, independent clock that drifted
     * from the alarm and would tick to 0:00 with nothing scheduled behind it.
     */
    nextInMs() {
        if (!this.running) return null;
        if (this.nextAlarmAt) return Math.max(0, this.nextAlarmAt - Date.now());
        if (!this.settings.startedAt) return null;
        const period = this.settings.interval * 60000;
        const elapsed = Date.now() - this.settings.startedAt;
        if (elapsed < 0) return period;
        return period - (elapsed % period);
    }

    updateStatus() {
        const heroCard = document.getElementById('heroCard');
        // corner badge carries the state, bottom line carries the countdown
        const countEl = document.getElementById('heroCountdown');

        if (this.running) {
            const left = this.nextInMs();
            if (left == null) {
                if (countEl) countEl.innerHTML = `<span>Every</span> <b>${this.settings.interval} min</b>`;
            } else {
                const s = Math.max(0, Math.round(left / 1000));
                const mm = Math.floor(s / 60);
                const ss = String(s % 60).padStart(2, '0');
                // only the digits change each second: touch just those
                const b = countEl?.querySelector('b.cd-time');
                if (b) { if (b.textContent !== `${mm}:${ss}`) b.textContent = `${mm}:${ss}`; }
                else if (countEl) countEl.innerHTML = `<span>Next in</span> <b class="cd-time">${mm}:${ss}</b>`;
            }
            heroCard?.classList.add('live');
            heroCard?.classList.remove('planned');

            // progress toward the next reminder
            const fill = document.getElementById('heroProgressFill');
            if (fill) {
                const period = this.settings.interval * 60000;
                const pct = left == null ? 0 : (1 - left / period) * 100;
                // no transition across the wrap-around, or it animates backwards
                fill.style.transition = pct < 2 ? 'none' : '';
                fill.style.transform = `translateX(${(pct - 100).toFixed(1)}%)`;
            }
            this.startCountdown();
        } else {
            // off, but the daily hours will start them: say when
            const plan = this.settings.schedule;
            const planned = this.canPlanDays && plan.on;
            if (countEl) countEl.innerHTML = planned
                ? `<span>${this.nextStartLabel()}</span> <b>${this.fmtMinute(plan.start)}</b>`
                : '';
            heroCard?.classList.toggle('planned', planned);
            heroCard?.classList.remove('live');
            const fill = document.getElementById('heroProgressFill');
            if (fill) { fill.style.transition = 'none'; fill.style.transform = 'translateX(-100%)'; }
            this.stopCountdown();
        }
    }

    /**
     * One-shot "it's live now" moment on Start. On Home, the holo colours fly
     * out of Start's icon and up into the naam, and the glow lights where they
     * land (flyHolo); the naam's little lift waits for them. Elsewhere, or in
     * battery saver / reduced motion, it just lights at once.
     */
    igniteHero() {
        const card = document.getElementById('heroCard');
        const ignite = () => {
            if (!card) return;
            card.classList.remove('charging', 'ignite');
            void card.offsetWidth;
            card.classList.add('ignite');
            setTimeout(() => card.classList.remove('ignite'), 900);
        };
        const calm = this.settings.batterySaver || matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (card && !calm && this.homePage?.classList.contains('active')) {
            card.classList.add('charging');   // the glow holds off until the colours arrive
            this.flyHolo(ignite);
        } else {
            ignite();
        }
        const btn = this.actionBtn;
        if (btn) {
            btn.classList.remove('fired');
            void btn.offsetWidth;
            btn.classList.add('fired');
            setTimeout(() => btn.classList.remove('fired'), 750);
        }
    }

    /**
     * The Start flight: a soft holo orb and a scatter of coloured motes leave
     * the play icon's spot on Start and arc up into the naam, the orb swelling
     * and fading as it reaches it. Plain elements on a fixed layer, moved only
     * by transform and opacity (on the GPU), removed when done. onLand runs as
     * they arrive, so the glow and the naam's lift meet them.
     */
    flyHolo(onLand) {
        const btn = this.actionBtn, naam = this.currentNaam;
        if (!btn || !naam) { onLand(); return; }
        const b = btn.getBoundingClientRect(), n = naam.getBoundingClientRect();
        const x0 = b.left + 28, y0 = b.top + b.height / 2;   // where the play circle sits
        const dx = n.left + n.width / 2 - x0, dy = n.top + n.height / 2 - y0;
        const layer = document.createElement('div');
        layer.className = 'holo-fly';
        layer.setAttribute('aria-hidden', 'true');
        document.body.appendChild(layer);
        const DUR = 780;
        const fly = (el, size, bow, ex, ey, delay, dur, endScale) => {
            Object.assign(el.style, { left: x0 + 'px', top: y0 + 'px', width: size + 'px', height: size + 'px' });
            layer.appendChild(el);
            el.animate([
                { transform: 'translate(-50%, -50%) scale(.6)', opacity: 0 },
                { transform: 'translate(-50%, -50%) scale(1)', opacity: 1, offset: .12 },
                { transform: `translate(-50%, -50%) translate(${dx * .4 + bow}px, ${dy * .55}px) scale(1.15)`, opacity: 1, offset: .55 },
                { transform: `translate(-50%, -50%) translate(${dx + ex}px, ${dy + ey}px) scale(${endScale})`, opacity: 0 },
            ], { duration: dur, delay, easing: 'cubic-bezier(.5, 0, .25, 1)', fill: 'both' });
        };
        const orb = document.createElement('span');
        orb.className = 'holo-orb';
        fly(orb, 40, -50, 0, 0, 0, DUR, 6);
        const COLS = ['#ff7ab8', '#ffcb52', '#6fe6a8', '#63b6ff', '#ad85ff', '#ffb0d8', '#9fdcff', '#c9b6ff'];
        for (let i = 0; i < 12; i++) {
            const dot = document.createElement('span');
            dot.className = 'holo-mote';
            dot.style.setProperty('--c', COLS[i % COLS.length]);
            fly(dot, 7 + Math.random() * 9, (Math.random() - .5) * 200, (Math.random() - .5) * 120,
                (Math.random() - .5) * 50, 30 + i * 22, DUR - 60 + Math.random() * 160, .4);
        }
        setTimeout(onLand, DUR * .78);
        setTimeout(() => layer.remove(), DUR + 600);
    }

    /** Interval changed: the service re-armed, so re-anchor the countdown to match. */
    rearmCountdown() {
        this.nextAlarmAt = this.running
            ? Date.now() + this.settings.interval * 60000
            : null;
    }

    /** Ticks the countdown only while running and on-screen. */
    startCountdown() {
        if (this._cd || document.visibilityState !== 'visible') return;
        this._cd = setInterval(() => {
            if (!this.running) return this.stopCountdown();
            // Reached zero: the alarm has just fired and the service has already
            // armed the next one. Ask for the new due time rather than sitting on
            // a stuck 0:00 — which is exactly how the old countdown lied.
            if (this.nextAlarmAt && Date.now() >= this.nextAlarmAt && !this._resyncing) {
                this._resyncing = true;
                setTimeout(async () => {
                    await this.checkRunningStatus();
                    this.updateBtn();
                    this._resyncing = false;
                }, 1500);
            }
            this.updateStatus();
        }, 1000);
    }

    stopCountdown() {
        if (this._cd) { clearInterval(this._cd); this._cd = null; }
    }

    updateBtn() {
        const on = this.running;
        this.actionBtn.classList.toggle('stop', on);
        this.actionBtn.innerHTML =
            `<svg class="ic"><use href="#i-${on ? 'stop' : 'play'}-fill" /></svg><span>${on ? 'Stop' : 'Start'}</span>`;
    }

    async updateNative() {
        if (!this.isNative || !this.OverlayReminder) return;
        // off now, but the daily hours will start them — with today's settings
        if (!this.running) {
            if (this.settings.schedule.on) await this.pushSchedule();
            return;
        }
        try {
            await this.OverlayReminder.updateSettings({
                naam: this.settings.naam,
                interval: this.settings.interval,
                dismiss: this.settings.duration,
                vibration: this.settings.vibration,
                sound: this.settings.sound,
                style: this.settings.popupStyle
            });
        } catch (e) { }
    }

    /* ============ EVERY DAY — reminders on and off by themselves ============
       The hours live in settings.schedule as minutes after midnight. The phone
       keeps them (DailySchedule.java) and switches reminders at each edge, with
       the naam and interval set here — the app needn't be open. Start and Stop
       still work in between; the next edge takes over from there. */

    /** 360 → "6:00 AM" */
    fmtMinute(m) {
        const h = Math.floor(m / 60);
        return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
    }

    /**
     * The hours for the tile, where room is tight: "6 – 8 AM" when both fall in
     * the same half of the day, else "10:30 AM – 12:45 PM"; ":00" left off.
     */
    fmtRange(start, end) {
        const half = m => (m < 720 ? 'AM' : 'PM');
        const time = m => {
            const h = Math.floor(m / 60), mm = m % 60;
            return `${h % 12 || 12}${mm ? ':' + String(mm).padStart(2, '0') : ''}`;
        };
        // overnight (9 PM – 8 PM) keeps both halves, so it never reads backwards
        return half(start) === half(end) && end > start
            ? `${time(start)} – ${time(end)} ${half(end)}`
            : `${time(start)} ${half(start)} – ${time(end)} ${half(end)}`;
    }

    /** The hours keep to one line: too long for the tile, they go a size smaller till they fit. */
    fitDayHours() {
        const el = this.dayPlanHours;
        if (!el) return;
        el.style.fontSize = '';
        const room = el.clientWidth, need = el.scrollWidth;
        if (!room || need <= room) return;
        const size = parseFloat(getComputedStyle(el).fontSize);
        el.style.fontSize = `${Math.max(10, Math.floor(size * room / need * 2) / 2)}px`;
    }

    /**
     * Only the app can wake itself at a set time — a web page can't, so a site
     * never offers the hours. The local preview shows them, to see and try the
     * screens (the phone part only runs in the app).
     */
    get canPlanDays() {
        return this.isNative || ['localhost', '127.0.0.1'].includes(location.hostname);
    }

    renderDayPlan() {
        this.dayPlanSect?.classList.toggle('hide', !this.canPlanDays);
        const plan = this.settings.schedule;
        if (this.dayPlanToggle) this.dayPlanToggle.checked = plan.on;
        // until hours have been chosen, the tile asks for them rather than showing defaults
        if (this.dayPlanHours) {
            this.dayPlanHours.textContent = plan.set ? this.fmtRange(plan.start, plan.end) : 'Set time';
            this.fitDayHours();
        }
        document.getElementById('dayPlan')?.classList.toggle('on', plan.on);
    }

    /**
     * "New" on the Auto start tile: on the first two app opens after it arrived,
     * then never again — and not at all once the tile has been tapped. Counted
     * once per launch, so it isn't there every day.
     */
    showNewTag() {
        const tag = document.getElementById('dayPlanNew');
        if (!tag || !this.canPlanDays) return;
        let shown = 0;
        try { shown = parseInt(localStorage.getItem('naamjaap_new_autostart'), 10) || 0; } catch (e) { }
        if (shown >= 2) return;
        tag.classList.remove('hide');
        try { localStorage.setItem('naamjaap_new_autostart', String(shown + 1)); } catch (e) { }
    }

    /** They've found it: the tag goes, for good. */
    seenNewTag() {
        document.getElementById('dayPlanNew')?.classList.add('hide');
        try { localStorage.setItem('naamjaap_new_autostart', '99'); } catch (e) { }
    }

    /** What will run each day: the interval and naam set on Home. */
    renderDayPlanNote() {
        const note = document.getElementById('dayPlanNote');
        if (note) note.textContent = `हर ${this.settings.interval} मिनट · ${this.settings.naam}`;
    }

    openDayPlan() {
        this.vib();
        const plan = this.settings.schedule;
        // edited here, saved only by Turn on / Save
        this._dayDraft = { start: plan.start, end: plan.end };
        if (!this.dayWheel) {
            const el = document.getElementById('dayWheel');
            if (el) this.dayWheel = new TimeWheel(el, {
                onChange: minutes => this.setDayDraft(minutes),
                onTick: () => this.tick()
            });
        }
        this.renderDayPlanNote();
        const save = document.getElementById('dayPlanSave');
        if (save) save.textContent = plan.on ? 'Save' : 'Turn on';
        document.getElementById('dayPlanOff')?.classList.toggle('hide', !plan.on);
        this.dayPlanSheet?.classList.add('show');
        this.pickDayEdge('start');
    }

    /** Which time the wheel sets: when they start, or when they stop. */
    pickDayEdge(edge) {
        if (!this._dayDraft) return;
        this._dayEdge = edge;
        this.dayPlanSheet?.querySelectorAll('.day-time').forEach(b => {
            const on = b.dataset.edge === edge;
            b.classList.toggle('active', on);
            b.setAttribute('aria-checked', String(on));
        });
        this.dayWheel?.set(this._dayDraft[edge]);
        this.renderDayDraft();
    }

    setDayDraft(minutes) {
        if (!this._dayDraft) return;
        this._dayDraft[this._dayEdge] = minutes;
        this.renderDayDraft();
    }

    renderDayDraft() {
        const d = this._dayDraft;
        if (!d) return;
        const start = document.getElementById('dayStartVal');
        const end = document.getElementById('dayEndVal');
        if (start) start.textContent = this.fmtMinute(d.start);
        if (end) end.textContent = this.fmtMinute(d.end);
    }

    closeDayPlan() {
        this.dayPlanSheet?.classList.remove('show');
    }

    /**
     * The daily hours on (with these times) or off. Turning them on inside the
     * hours starts reminders now; outside them, the next start does.
     */
    async saveDayPlan(on, start, end, fromSheet = false, confirmed = false) {
        if (start == null || end == null) {
            this.toast('समय चुनें', 'alert');
            this.renderDayPlan();
            return;
        }
        if (on && start === end) {
            this.toast('शुरू और बंद का समय अलग रखें', 'alert');
            this.renderDayPlan();
            return;
        }
        if (on && !(await this.readyForDayPlan(confirmed, () => this.saveDayPlan(on, start, end, fromSheet, true)))) {
            this.renderDayPlan();      // the switch goes back off
            return;
        }
        // chosen in the sheet, or chosen before and kept
        this.settings.schedule = { on, start, end, set: fromSheet || this.settings.schedule.set };
        this.saveImmediate();
        this.renderDayPlan();
        if (fromSheet) this.closeDayPlan();
        this.haptic(on ? 'success' : 'tap');

        const wasRunning = this.running;
        const r = await this.pushSchedule();
        if (!on) this.toast('रोज़ का समय बंद', 'bell-off');
        else if (r?.started && !wasRunning) this.toast(`चालू · आज ${this.fmtMinute(end)} तक`, 'check');
        else this.toast(`रोज़ ${this.fmtMinute(start)} – ${this.fmtMinute(end)}`, 'check');
        this.updateStatus();
    }

    /**
     * What Start asks for, asked now: the morning's start happens with nobody
     * there to answer. Anything missing goes to the same setup sheet Start
     * uses; once it's done, the sheet's button turns the hours on (`then`).
     * Some way to show the naam is a must; without the battery exemption the
     * sheet's "Turn on anyway" still lets the hours be set.
     */
    async readyForDayPlan(confirmed = false, then = null) {
        if (!this.isNative || !this.OverlayReminder) return true;
        await this.checkPerm();
        const need = this.setupNeeds(), done = this.setupDone();
        const noWay = (need.overlay && !done.overlay) || (need.notif && !done.notif);
        if (noWay || (!done.battery && !confirmed)) {
            this.openSetupSheet(then);
            return false;
        }
        return true;
    }

    /** Hand the hours, and what to remind with, to the phone. */
    async pushSchedule() {
        if (!this.isNative || !this.OverlayReminder?.setSchedule) return null;
        const plan = this.settings.schedule;
        try {
            const r = await this.OverlayReminder.setSchedule({
                on: plan.on,
                start: plan.start,
                end: plan.end,
                naam: this.settings.naam,
                interval: this.settings.interval,
                dismiss: this.settings.duration,
                vibration: this.settings.vibration,
                sound: this.settings.sound,
                style: this.settings.popupStyle
            });
            if (r?.started && !this.running) {
                // inside the hours: they started this moment — as Start would show it
                this.running = true;
                this.settings.startedAt = Date.now();
                this.rearmCountdown();
                this.updateBtn();
                this.igniteHero();
                this.saveImmediate();
            }
            return r;
        } catch (e) {
            console.error('Could not set the daily hours', e);
            return null;
        }
    }

    /** "Starts at" while today's start is still ahead, "Starts tomorrow" once it's passed. */
    nextStartLabel() {
        const now = new Date();
        return now.getHours() * 60 + now.getMinutes() < this.settings.schedule.start ? 'Starts at' : 'Starts tomorrow';
    }

    showPopup() {
        this.presentPopup();
        this.vib();
        // Play naam sound if enabled (web mode)
        if (this.settings.sound) {
            this.playNaamSound();
        }
        // Track this chant in history (web mode only — native tracks in Java)
        if (!this.isNative) {
            this.trackChant();
        }
        setTimeout(() => this.hidePopup(), this.settings.duration * 1000);
    }
    hidePopup() {
        this.popup.classList.remove('show');
        this.stage?.hide();
        // Stop any playing naam sound
        this.stopNaamSound();
    }

    // History tracking (web fallback only)
    trackChant() {
        this.markJapDay();
        this.history.totalChants++;
        const today = new Date();
        const dayOfWeek = (today.getDay() + 6) % 7;
        this.history.weeklyData[dayOfWeek]++;

        this.history.recentActivity.unshift({
            naam: this.settings.naam,
            timestamp: Date.now()
        });
        if (this.history.recentActivity.length > 20) {
            this.history.recentActivity.pop();
        }
        this.saveHistory();
    }

    async updateHistoryUI() {
        // Fetch real data from native plugin
        if (this.isNative && this.OverlayReminder) {
            try {
                const data = await this.OverlayReminder.getHistory();
                if (data) {
                    this.history.totalChants = data.totalChants || 0;
                    if (typeof data.japDays === 'string') this.nativeDays = data.japDays.split(',').filter(Boolean);
                    // Convert JSONArray to JS array
                    if (data.weeklyData) {
                        const wd = data.weeklyData;
                        this.history.weeklyData = Array.isArray(wd) ? wd :
                            [wd[0] || 0, wd[1] || 0, wd[2] || 0, wd[3] || 0, wd[4] || 0, wd[5] || 0, wd[6] || 0];
                    }
                    if (data.recentActivity) {
                        const ra = data.recentActivity;
                        this.history.recentActivity = Array.isArray(ra) ? ra :
                            Array.from({ length: ra.length || 0 }, (_, i) => ra[i]);
                    }
                }
            } catch (e) { console.log('Failed to fetch native history', e); }
        }

        // Every jap counts here: the reminders seen and the beads counted on the
        // Counter. The all-time total is the All time tab's heading (renderWeek).
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        this.archiveReminderWeek();
        // today, not "this week": the curve above already covers the last 7 days,
        // and a Monday-to-Sunday week beside it read as a different number
        set('historyStreak', this.refreshStreak().toLocaleString());
        set('historyToday', this.japsLookup()(new Date()).toLocaleString());
        set('historyMalas', this.lifetimeMalas().toLocaleString());

        this.renderWeek();
        this.updateActivityList();
    }

    /**
     * Reminders are only kept for the current week (weeklyData, reset every
     * Monday), so Month and All time would lose them. Each time History loads,
     * this week's days are filed by date — { 'YYYY-MM-DD': count } — and kept
     * about a year, like the Counter's archive.
     */
    archiveReminderWeek() {
        const wd = this.history.weeklyData;
        if (!Array.isArray(wd) || wd.length !== 7) return;
        let days = {};
        try { days = JSON.parse(localStorage.getItem('naamjaap_reminder_days')) || {}; } catch (e) { }
        const now = new Date();
        const dow = (now.getDay() + 6) % 7;
        for (let i = 0; i <= dow; i++) {
            const d = new Date(now);
            d.setDate(now.getDate() - (dow - i));
            const key = this._dateKey(d);
            if (wd[i]) days[key] = wd[i];
            else delete days[key];
        }
        const keys = Object.keys(days).sort();
        while (keys.length > 400) delete days[keys.shift()];
        try { localStorage.setItem('naamjaap_reminder_days', JSON.stringify(days)); } catch (e) { }
        this._reminderDays = days;
    }

    /**
     * Every jap on a date — counted on the Counter plus reminders seen — as a
     * lookup that reads storage once, not once per day of a year.
     */
    japsLookup() {
        const today = this.loadCounter();
        const hist = this.loadCounterHistory();
        const rem = this._reminderDays || {};
        return d => {
            const k = this._dateKey(d);
            const c = k === today.date ? (today.count || 0) : (hist[k]?.count || 0);
            return c + (rem[k] || 0);
        };
    }

    /**
     * The points for the picked span, always ending today at the right — so
     * the curve fills the chart from the first day instead of being one dot on
     * a Monday.
     *   week  — the last 7 days, each labelled by its weekday
     *   month — the last 30 days, a date every 7th day back from today
     *   all   — month by month (last 12) once there are 4+ months of japs;
     *           before that, week by week (last 12)
     */
    trendSeries(range) {
        const now = new Date();
        const S = { points: [], labels: [], today: 0 };
        const japsOn = this.japsLookup();
        const ago = n => { const d = new Date(now); d.setDate(now.getDate() - n); return d; };
        const short = d => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

        if (range === 'all') {
            const keys = [...Object.keys(this.loadCounterHistory()), ...Object.keys(this._reminderDays || {})].sort();
            const first = keys.length ? new Date(keys[0] + 'T00:00') : now;
            const months = (now.getFullYear() - first.getFullYear()) * 12 + now.getMonth() - first.getMonth() + 1;
            if (months >= 4) {
                const span = Math.min(12, months);
                for (let i = span - 1; i >= 0; i--) {
                    const m = new Date(now.getFullYear(), now.getMonth() - i, 1);
                    const last = i === 0 ? now.getDate() : new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
                    let sum = 0;
                    for (let day = 1; day <= last; day++) sum += japsOn(new Date(m.getFullYear(), m.getMonth(), day));
                    S.points.push(sum);
                    S.labels.push(m.toLocaleDateString(undefined, { month: 'narrow' }));
                }
                S.name = i => new Date(now.getFullYear(), now.getMonth() - (span - 1 - i), 1)
                    .toLocaleDateString(undefined, { month: 'long' });
            } else {
                for (let w = 11; w >= 0; w--) {
                    let sum = 0;
                    for (let k = 0; k < 7; k++) sum += japsOn(ago(w * 7 + k));
                    S.points.push(sum);
                    S.labels.push(w % 4 === 0 ? short(ago(w * 7)) : '');
                }
                S.name = i => (i === 11 ? 'This week' : `Week of ${short(ago((11 - i) * 7 + 6))}`);
            }
            S.title = 'All time';
        } else if (range === 'month') {
            for (let i = 29; i >= 0; i--) {
                S.points.push(japsOn(ago(i)));
                S.labels.push(i % 7 === 0 ? String(ago(i).getDate()) : '');
            }
            S.title = 'Last 30 days';
            S.name = i => (i === 29 ? 'Today' : short(ago(29 - i)));
        } else {
            const letters = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
            for (let i = 6; i >= 0; i--) {
                S.points.push(japsOn(ago(i)));
                S.labels.push(letters[ago(i).getDay()]);
            }
            S.title = 'Last 7 days';
            S.name = i => (i === 6 ? 'Today' : ago(6 - i).toLocaleDateString(undefined, { weekday: 'long' }));
        }
        S.today = S.points.length - 1;
        return S;
    }

    /** A smooth path through the points that never overshoots below zero (monotone cubic). */
    trendPath(p) {
        const n = p.length;
        if (n < 2) return '';
        const dx = [], m = [], t = [];
        for (let i = 0; i < n - 1; i++) {
            dx[i] = p[i + 1].x - p[i].x;
            m[i] = (p[i + 1].y - p[i].y) / dx[i];
        }
        t[0] = m[0];
        t[n - 1] = m[n - 2];
        for (let i = 1; i < n - 1; i++) {
            t[i] = m[i - 1] * m[i] <= 0 ? 0
                : 3 * (dx[i - 1] + dx[i]) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
        }
        let d = `M${p[0].x.toFixed(1)},${p[0].y.toFixed(1)}`;
        for (let i = 0; i < n - 1; i++) {
            const h = dx[i] / 3;
            d += `C${(p[i].x + h).toFixed(1)},${(p[i].y + t[i] * h).toFixed(1)} ${(p[i + 1].x - h).toFixed(1)},${(p[i + 1].y - t[i + 1] * h).toFixed(1)} ${p[i + 1].x.toFixed(1)},${p[i + 1].y.toFixed(1)}`;
        }
        return d;
    }

    /**
     * Week / Month / All time as one soft gold curve. The heading carries the
     * span's total; the picked point (today by default) gets a dot, a drop line
     * and its number in an ink bubble. Tap or drag across the chart to read
     * another day.
     */
    renderWeek(animate = true, reuse = false) {
        const wrap = document.getElementById('weekChart');
        if (!wrap) return;
        this.histRange = this.histRange || 'week';

        // picking a day or resizing redraws the same data — don't rebuild it
        const S = reuse && this._trendS ? this._trendS : (this._trendS = this.trendSeries(this.histRange));
        const n = S.points.length;
        const known = S.points.map((v, i) => (v == null ? -1 : i)).filter(i => i >= 0);
        if (this.trendSel == null || S.points[this.trendSel] == null) this.trendSel = known.length ? known[known.length - 1] : 0;

        const W = wrap.clientWidth || 320, H = 170, padT = 44, padB = 4, padX = 14;
        const max = Math.max(0, ...known.map(i => S.points[i]));
        const top = Math.max(10, max * 1.15);
        const x = i => padX + (n > 1 ? i * (W - 2 * padX) / (n - 1) : (W - 2 * padX) / 2);
        const y = v => padT + (1 - v / top) * (H - padT - padB);
        const base = y(0);
        const pts = known.map(i => ({ x: x(i), y: y(S.points[i]) }));
        const line = this.trendPath(pts);
        const area = line ? `${line}L${pts[pts.length - 1].x.toFixed(1)},${base}L${pts[0].x.toFixed(1)},${base}Z` : '';
        const sel = this.trendSel, sx = x(sel), sy = y(S.points[sel] || 0);

        wrap.classList.toggle('grow', animate);
        wrap.innerHTML = `
            <svg viewBox="0 0 ${W} ${H}" height="${H}" aria-hidden="true">
                <defs><linearGradient id="trWash" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" style="stop-color:var(--ink);stop-opacity:.1"/>
                    <stop offset="1" style="stop-color:var(--ink);stop-opacity:0"/>
                </linearGradient></defs>
                <line class="tr-base" x1="${padX}" x2="${W - padX}" y1="${base}" y2="${base}"/>
                ${area ? `<path class="tr-area" d="${area}" fill="url(#trWash)"/>` : ''}
                ${line ? `<path class="tr-line" d="${line}"/>` : ''}
                <line class="tr-drop" x1="${sx}" x2="${sx}" y1="${sy}" y2="${base}"/>
                <circle class="tr-dot" cx="${sx}" cy="${sy}" r="6"/>
            </svg>
            <div class="tr-tip" style="left:${sx}px;top:${sy}px">${(S.points[sel] || 0).toLocaleString()}</div>
            <div class="tr-x">${S.labels.map((l, i) => l || i === S.today
                ? `<span class="${[i === S.today ? 'today' : '', i === sel ? 'sel' : ''].join(' ')}" style="left:${x(i)}px">${l || ''}</span>`
                : '').join('')}</div>`;
        const path = wrap.querySelector('.tr-line');
        if (path) path.style.setProperty('--len', Math.ceil(path.getTotalLength()));

        // tap or drag to read a day
        const pick = e => {
            const r = wrap.getBoundingClientRect();
            const px = e.clientX - r.left;
            let best = this.trendSel, d = Infinity;
            known.forEach(i => { const k = Math.abs(x(i) - px); if (k < d) { d = k; best = i; } });
            if (best !== this.trendSel) { this.trendSel = best; this.tick(); this.renderWeek(false, true); }
        };
        wrap.onpointerdown = e => { pick(e); wrap.setPointerCapture?.(e.pointerId); wrap.onpointermove = pick; };
        wrap.onpointerup = wrap.onpointercancel = () => { wrap.onpointermove = null; };

        // the heading: the span's name and its total; the bubble names the picked day
        const title = document.getElementById('histRangeTitle');
        if (title) title.textContent = S.title;
        const out = document.getElementById('weekReadout');
        if (out) {
            const total = this.histRange === 'all'
                ? (this.history.totalChants || 0) + this.countedAllTime()
                : known.reduce((s, i) => s + S.points[i], 0);
            out.textContent = `${total.toLocaleString()} jap${total === 1 ? '' : 's'}`;
        }
        wrap.setAttribute('aria-label', `${S.name(sel)}: ${(S.points[sel] || 0).toLocaleString()} japs`);

        // redraw at the new width when the page resizes
        if (!this._trendRO && typeof ResizeObserver !== 'undefined') {
            let w = W;
            this._trendRO = new ResizeObserver(() => {
                if (wrap.clientWidth && Math.abs(wrap.clientWidth - w) > 1) { w = wrap.clientWidth; this.renderWeek(false, true); }
            });
            this._trendRO.observe(wrap);
        }
    }

    updateActivityList() {
        const list = document.getElementById('activityList');
        if (!list) return;

        // the latest few, not all twenty — History should end, not scroll forever
        const items = (this.history.recentActivity || []).filter(Boolean).slice(0, 8);

        // Grouped by day, the way the Menu groups its rows. A flat list of
        // "2h ago, 3h ago, 1d ago…" made it hard to see what a day looked like.
        const dayOf = ts => new Date(ts).toDateString();
        const today = dayOf(Date.now());
        const y = new Date(); y.setDate(y.getDate() - 1);
        const yesterday = y.toDateString();

        const byDay = new Map();
        const groupFor = (key, ts) => {
            if (!byDay.has(key)) byDay.set(key, { key, ts, items: [], counted: null });
            return byDay.get(key);
        };
        items.forEach(item => groupFor(item.timestamp ? dayOf(item.timestamp) : today, item.timestamp || Date.now()).items.push(item));
        // the Counter's taps, one row per day for the last week — each tap
        // listed on its own would bury the reminders
        for (let back = 0; back < 7; back++) {
            const d = new Date();
            d.setDate(d.getDate() - back);
            d.setHours(12, 0, 0, 0);
            const day = this.countedOn(d);
            if (day.count) groupFor(d.toDateString(), d.getTime()).counted = day;
        }
        const groups = [...byDay.values()].sort((a, b) => b.ts - a.ts);

        if (groups.length === 0) {
            list.innerHTML = `
                <div class="empty">
                    <span class="empty-ic"><svg class="ic"><use href="#i-mala" /></svg></span>
                    <span class="empty-title">No japs yet</span>
                    <span class="empty-sub">Start reminders on Home, or count on the Counter — every jap shows up here.</span>
                </div>`;
            return;
        }

        list.innerHTML = groups.map(g => {
            const label = g.key === today ? 'Today'
                : g.key === yesterday ? 'Yesterday'
                    : new Date(g.ts).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
            const c = g.counted;
            const countedRow = c ? `
                <div class="activity-item counted">
                    <svg class="ic activity-mala" aria-hidden="true"><use href="#i-mala" /></svg>
                    <div class="activity-info">
                        <span class="activity-what">Counted on the mala</span>
                        <span class="activity-time">${c.count.toLocaleString()}${c.malas ? ` · ${c.malas} mala${c.malas === 1 ? '' : 's'}` : ''}</span>
                    </div>
                </div>` : '';
            const rows = countedRow + g.items.map(item => `
                <div class="activity-item">
                    <div class="activity-dot"></div>
                    <div class="activity-info">
                        <span class="activity-naam">${item.naam || 'राम'}</span>
                        <span class="activity-time">${this.activityTime(item.timestamp)}</span>
                    </div>
                </div>`).join('');
            return `<div class="act-group">
                        <div class="group-cap">${label}</div>
                        <div class="group">${rows}</div>
                    </div>`;
        }).join('');
    }

    /** Within the last hour a relative time reads best; after that, the clock. */
    activityTime(ts) {
        if (!ts) return '';
        const s = Math.floor((Date.now() - ts) / 1000);
        if (s < 60) return 'Just now';
        if (s < 3600) return `${Math.floor(s / 60)}m ago`;
        return new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    }

    /**
     * Insights sheet — everything derivable from what we already store.
     * Replaces the header button that previously did nothing.
     */
    showInsights() {
        this.refreshStreak();   // the app may have been open across midnight
        const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
        // the same japs as the page: reminders seen plus beads counted
        const seen = this.history.weeklyData || [0, 0, 0, 0, 0, 0, 0];
        const countedWeek = this.countedWeek();
        const data = countedWeek.map((c, i) => (seen[i] || 0) + c);
        const todayJaps = data[(new Date().getDay() + 6) % 7];
        const weekTotal = data.reduce((a, b) => a + (b || 0), 0);
        const active = data.filter(v => v > 0).length;
        const bestVal = Math.max(...data, 0);
        const bestIdx = data.indexOf(bestVal);
        const counter = this.loadCounter();

        // most-japped naam across the activity we keep
        const tally = {};
        (this.history.recentActivity || []).forEach(a => {
            if (a && a.naam) tally[a.naam] = (tally[a.naam] || 0) + 1;
        });
        const top = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0];

        document.getElementById('inBest').textContent = bestVal.toLocaleString();
        document.getElementById('inBestCap').textContent =
            bestVal > 0 ? `Best day — ${DAYS[bestIdx]}` : 'No japs yet this week';

        const rows = [
            ['Current streak', `${this.streak.currentStreak} day${this.streak.currentStreak === 1 ? '' : 's'}`],
            ['This week', weekTotal.toLocaleString()],
            ['Daily average', active ? Math.round(weekTotal / active).toLocaleString() : '0'],
            ['Days practised', `${active} of 7`],
            ['Today', `${todayJaps.toLocaleString()} japs`],
            ['Malas today', counter.malas.toLocaleString()],
            ['Malas all time', this.lifetimeMalas().toLocaleString()],
            ['All time', ((this.history.totalChants || 0) + this.countedAllTime()).toLocaleString()],
            // where the all-time japs came from — kept here, off the History page
            ['Counted', this.countedAllTime().toLocaleString()],
            ['From reminders', (this.history.totalChants || 0).toLocaleString()]
        ];
        if (top) rows.push(['Most japped', top, true]);

        document.getElementById('insightRows').innerHTML = rows.map(([k, v, dev]) =>
            `<div class="row static">
                <span class="row-body"><span class="row-text">${k}</span></span>
                <span class="row-value${dev ? ' dev' : ''}">${v}</span>
            </div>`).join('');

        document.getElementById('insightsModal')?.classList.add('show');
    }

    async shareProgress() {
        this.vib();
        const total = ((this.history.totalChants || 0) + this.countedAllTime()).toLocaleString();
        const streak = this.streak.currentStreak;
        const text = `🙏 मैंने अब तक ${total} बार नाम जप किया है`
            + (streak ? ` — ${streak} दिन से लगातार!` : '!')
            + `\n\nNaam Jap Reminder App:\nhttps://play.google.com/store/apps/details?id=com.naamjaap.app`;

        if (this.isNative && this.Share) {
            try { await this.Share.share({ title: 'Naam Jap', text, dialogTitle: 'Share progress' }); }
            catch (e) { /* user cancelled */ }
        } else if (navigator.share) {
            try { await navigator.share({ title: 'Naam Jap', text }); }
            catch (e) { if (e.name !== 'AbortError') this.toast('शेयर नहीं हो पाया', 'alert'); }
        } else {
            this.toast('Sharing यहाँ उपलब्ध नहीं है', 'info');
        }
    }

    // Debounced save for history - reduces battery drain from frequent writes
    saveHistory() {
        if (this._historySaveTimeout) clearTimeout(this._historySaveTimeout);
        this._historySaveTimeout = setTimeout(() => {
            localStorage.setItem('naamjaap_history', JSON.stringify(this.history));
            this._historySaveTimeout = null;
        }, 1000);
    }

    loadHistory() {
        try {
            const saved = localStorage.getItem('naamjaap_history');
            if (saved) {
                const data = JSON.parse(saved);
                this.history = { ...this.history, ...data };
                this.checkWeekReset();
            }
        } catch (e) { console.log('Failed to load history', e); }
    }

    checkWeekReset() {
        const lastReset = localStorage.getItem('naamjaap_week_start');
        const now = new Date();
        const monday = new Date(now);
        monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
        monday.setHours(0, 0, 0, 0);
        const mondayStr = monday.getFullYear() + '-' + String(monday.getMonth() + 1).padStart(2, '0') + '-' + String(monday.getDate()).padStart(2, '0');

        if (lastReset !== mondayStr) {
            this.history.weeklyData = [0, 0, 0, 0, 0, 0, 0];
            localStorage.setItem('naamjaap_week_start', mondayStr);
            this.saveHistory();
        }
    }

    async checkPerm() {
        if (!this.isNative || !this.OverlayReminder) { this.updatePermUI(true); return; }
        try {
            const r = await this.OverlayReminder.checkPermission();
            this.permGranted = r.granted;
            this.batteryOptimized = r.batteryOptimizationDisabled || false;
            this.updatePermUI(r.granted, this.batteryOptimized);
        } catch (e) { }
        // Never prompt from here — this runs on every resume. Just note the state.
        const LN = window.Capacitor?.Plugins?.LocalNotifications;
        if (LN) {
            try { this.notifGranted = (await LN.checkPermissions()).display === 'granted'; }
            catch (e) { }
        }
    }

    /** Opens "Display over other apps"; resolves once they're back, state refreshed. */
    async requestPerm() {
        if (!this.isNative || !this.OverlayReminder) return;
        try {
            await this.withTimeout(this.OverlayReminder.requestPermission(), 180000);
        } catch (e) { }
        await this.checkPerm();
    }

    /** Android's "always run in background?" dialog; resolves when it closes. */
    async requestBatteryOptimization() {
        if (!this.isNative || !this.OverlayReminder) return;
        if (this.batteryOptimized) return;

        try {
            await this.withTimeout(this.OverlayReminder.requestBatteryOptimization(), 60000);
        } catch (e) { console.error('Battery optimization request failed', e); }
    }

    /**
     * Notification permission (Android 13+), through the LocalNotifications
     * plugin — its requestPermissions() waits for the answer. Asked once, on the
     * first Start; `force` asks again, for the Notification style, which needs
     * it. After two refusals Android stops showing the dialog by itself.
     * @returns whether notifications are allowed now
     */
    async askNotifications(force = false) {
        const LN = window.Capacitor?.Plugins?.LocalNotifications;
        if (!this.isNative || !LN) return true;
        try {
            if ((await LN.checkPermissions()).display === 'granted') return (this.notifGranted = true);
            let asked = false;
            try { asked = !!localStorage.getItem('naamjaap_notif_asked'); } catch (e) { }
            if (asked && !force) return false;
            try { localStorage.setItem('naamjaap_notif_asked', '1'); } catch (e) { }
            this.notifGranted = (await LN.requestPermissions()).display === 'granted';
            return this.notifGranted;
        } catch (e) {
            console.log('Notification permission check failed', e);
            return true;   // don't block Start on a plugin hiccup
        }
    }

    /** Resolves with the promise, or with undefined after `ms` — whichever is first. */
    withTimeout(promise, ms) {
        return Promise.race([promise, new Promise(r => setTimeout(r, ms))]);
    }

    updatePermUI(ok, batteryOk = true) {
        if (ok && batteryOk) {
            this.permInfo.textContent = 'All permissions granted';
        } else if (ok && !batteryOk) {
            this.permInfo.textContent = 'Disable battery optimization for reliable reminders';
        } else {
            this.permInfo.textContent = 'Overlay permission needed';
        }
        // all good → say nothing; the sheet stays controls only
        this.permInfo.classList.toggle('hide', ok && batteryOk);
    }

    /**
     * One haptic vocabulary, five words:
     *   tick    — a selection changed (chips, tiles, toggles, tabs, each bead)
     *   tap     — a button did something
     *   heavy   — a big moment
     *   success — it worked (reminders on, mala complete)
     *   warn    — it didn't
     * On the phone these are Android's own tuned click effects (the plugin's
     * haptic()), not raw buzzes. The old path sent style 'light', which the
     * Haptics plugin doesn't recognise — it only knows 'LIGHT' — so it fell back
     * to HEAVY: every tap in the app was a full-strength 60ms buzz.
     */
    async haptic(kind = 'tap') {
        if (!this.settings.vibration) return;
        if (this.isNative) {
            if (this.OverlayReminder?.haptic) {
                try { await this.OverlayReminder.haptic({ kind }); return; } catch (e) { }
            }
            if (this.Haptics) {
                try {
                    if (kind === 'success' || kind === 'warn') {
                        await this.Haptics.notification({ type: kind === 'warn' ? 'WARNING' : 'SUCCESS' });
                    } else {
                        await this.Haptics.impact({ style: { tick: 'LIGHT', tap: 'LIGHT', heavy: 'HEAVY' }[kind] || 'LIGHT' });
                    }
                } catch (e) { console.log('Haptics error', e); }
            }
        } else if ('vibrate' in navigator) {
            navigator.vibrate({ tick: 8, tap: 12, heavy: 30, success: [14, 60, 10], warn: [20, 50, 20] }[kind] || 12);
        }
    }

    tick() { return this.haptic('tick'); }
    vib() { return this.haptic('tap'); }
    vibMedium() { return this.haptic('tick'); }
    vibStrong() { return this.haptic('heavy'); }

    applyTheme() {
        const n = this.settings.wallpaper;
        const own = n === OWN_WP ? this.ownWallpaper() : null;
        const wp = own ? OWN_WP : Number.isInteger(n) && n >= 1 && n <= WALLPAPERS ? n : 0;
        this.settings.wallpaper = wp;
        // the photos are all night scenes; their own photo wears the same dark
        // glass, over the same darkening, so text stays readable on any photo
        if (wp) this.settings.dark = true;
        document.body.classList.toggle('dark', this.settings.dark);
        document.body.classList.toggle('wallpaper', !!wp);
        // the photo only loads once one is chosen; Plain loads nothing
        // (set only when it changes: their own photo is a ~1 MB data URL)
        const layer = document.getElementById('wpLayer');
        const src = this.wallpaperSrc(wp);
        if (layer && layer._src !== src) {
            layer._src = src;
            layer.style.backgroundImage = src ? `url("${src}")` : '';
        }
        this.renderLook();
        if (this.malaExperience?.active) this.malaExperience.draw();
        this.holoMala?.wake();   // light or dark foil
    }

    /**
     * On a wallpaper the header mala turns silver; now and then a rainbow light
     * glides across it and on into "Naam" (the wordmark's own foil). The light
     * is a full-colour copy of the mark laid over the silver one, seen only
     * through a moving band (styles: .brand-mark .bm-glint).
     */
    setupMalaGlint() {
        const mark = document.querySelector('.nav-head .brand-mala');
        if (!mark || mark.parentElement.classList.contains('brand-mark')) return;
        const wrap = document.createElement('span');
        wrap.className = 'brand-mark';
        mark.before(wrap);
        wrap.append(mark);
        const glint = mark.cloneNode(true);
        glint.classList.add('bm-glint');
        wrap.append(glint);
    }

    /**
     * The header mala as a holographic foil sticker: the mark cut from
     * holo.spot's Prism foil (rainbow wedges round one centre, a white die-cut
     * edge). The mala stays still; the light circles slowly round it, so the
     * rainbow turns across the ring. The foil is baked (from _holo-bake.html)
     * into a sprite sheet per theme in assets/holo-mala; a small canvas plays
     * it, crossfading between neighbouring frames so the turn stays smooth at
     * a low frame rate. It draws only while Home shows and the app is in
     * front; battery saver and reduced motion get one still frame. If the
     * files don't load, the drawn SVG mala simply stays.
     */
    async setupHoloMala() {
        const wrap = document.querySelector('.nav-head .brand-mark');
        if (!wrap || this.holoMala) return;
        const dir = 'assets/holo-mala/';
        const load = src => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = dir + src; });
        let meta, foilL, foilD, edgeL, edgeD;
        try {
            meta = await (await fetch(dir + 'holo-mala.json')).json();
            [foilL, foilD, edgeL, edgeD] = await Promise.all(['foil-light.webp', 'foil-dark.webp', 'border-light.png', 'border-dark.png'].map(load));
        } catch (e) { return; }

        const cv = document.createElement('canvas');
        cv.className = 'holo-mala';
        cv.width = meta.w; cv.height = meta.h;
        // the mala itself keeps the mark's width; the die-cut edge sits round it
        cv.style.width = `calc(clamp(38px, 11.7vw, 44px) * ${meta.scale || 1})`;
        cv.style.aspectRatio = String(meta.aspect || meta.w / meta.h);
        cv.setAttribute('aria-hidden', 'true');
        wrap.append(cv);
        wrap.classList.add('holo');
        const ctx = cv.getContext('2d');

        const PERIOD = 28;               // seconds for the light to go once round
        // start where the opening's sweep of light ended (splash.js)
        let t = (window.holoMalaPhase || 0) * PERIOD, last = 0, raf = 0;
        const frame = n => [(n % meta.cols) * meta.w, Math.floor(n / meta.cols) * meta.h];
        const draw = () => {
            const dark = document.body.classList.contains('dark');   // dark and every wallpaper
            const foil = dark ? foilD : foilL;
            const f = (t / PERIOD * meta.frames) % meta.frames, i = Math.floor(f), k = f - i;
            ctx.clearRect(0, 0, meta.w, meta.h);
            ctx.globalAlpha = 1;
            ctx.drawImage(dark ? edgeD : edgeL, 0, 0);
            let [x, y] = frame(i);
            ctx.drawImage(foil, x, y, meta.w, meta.h, 0, 0, meta.w, meta.h);
            if (k > .002) {
                [x, y] = frame((i + 1) % meta.frames);
                ctx.globalAlpha = k;
                ctx.drawImage(foil, x, y, meta.w, meta.h, 0, 0, meta.w, meta.h);
                ctx.globalAlpha = 1;
            }
        };
        const calm = () => this.settings.batterySaver || matchMedia('(prefers-reduced-motion: reduce)').matches;
        const live = () => !document.hidden && this.homePage.classList.contains('active') && !calm();
        const tick = now => {
            raf = 0;
            if (!live()) { last = 0; return; }
            if (now - last >= 50) {      // ~20 fps is plenty for a slow turn
                if (last) t += Math.min(.2, (now - last) / 1000);
                last = now;
                draw();
            }
            raf = requestAnimationFrame(tick);
        };
        const wake = () => { draw(); if (!raf && live()) raf = requestAnimationFrame(tick); };
        this.holoMala = { wake };
        document.addEventListener('visibilitychange', wake);
        wake();
    }

    // === LOOK ===
    // Light / Dark and the wallpaper, in one sheet the moon opens.

    openLook() {
        this.renderLook();
        document.getElementById('lookSheet')?.classList.add('show');
    }

    closeLook() {
        document.getElementById('lookSheet')?.classList.remove('show');
    }

    /**
     * The sheet shows what's on: the theme's pill and the wallpaper's ring.
     * `look` is what was just tapped, so the sheet can answer before the
     * switch itself lands (setLook).
     */
    renderLook(look = this.settings) {
        document.querySelectorAll('#lookMode .seg-btn').forEach(b =>
            b.classList.toggle('active', (b.dataset.mode === 'dark') === !!look.dark));
        document.querySelectorAll('#wpGrid .wp-tile').forEach(b => {
            const on = +b.dataset.wp === look.wallpaper;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', String(on));
        });
        // their own photo: empty asks for one; chosen, it shows it
        const own = document.getElementById('wpOwn');
        if (own) {
            const photo = this.ownWallpaper();
            const on = photo && look.wallpaper === OWN_WP;
            own.classList.toggle('has', !!photo);
            own.classList.toggle('active', !!on);
            own.setAttribute('aria-pressed', String(!!on));
            // the photo is a data URL of ~1 MB: set it only when it changes,
            // not on every tap in the sheet
            if (own._photo !== photo) {
                own._photo = photo;
                own.style.backgroundImage = photo ? `url("${photo}")` : '';
            }
            document.getElementById('wpOwnSub').textContent = !photo ? 'अपनी photo को wallpaper बनाएँ'
                : on ? 'लगी हुई है' : 'लगाने के लिए tap करें';
            document.getElementById('wpOwnChip').textContent = !photo ? 'Upload' : on ? 'बदलें' : 'लगाएँ';
        }
        this.themeBtn?.setAttribute('aria-pressed', String(!!this.settings.dark));
    }

    /** Their own wallpaper photo (a data URL), or null. Read from storage once. */
    ownWallpaper() {
        if (this._ownWp === undefined) {
            try { this._ownWp = localStorage.getItem('naamjaap_wp_own') || null; } catch (e) { this._ownWp = null; }
        }
        return this._ownWp;
    }

    /**
     * A photo from the gallery becomes the wallpaper. It's shrunk to about a
     * screen's size first — a phone photo is several MB, far past what storage
     * keeps — and saved as WebP (JPEG where the WebView can't), then worn.
     */
    async setOwnWallpaper(file) {
        if (!/^image\//.test(file.type)) { this.toast('Photo चुनें', 'alert'); return; }
        let data;
        try {
            data = await this.shrinkPhoto(file, 1600);
        } catch (e) {
            console.log('Wallpaper photo failed', e);
            this.toast('यह photo नहीं लग पाई — दूसरी चुनें', 'alert');
            return;
        }
        try {
            localStorage.setItem('naamjaap_wp_own', data);
        } catch (e) {
            this.toast('Photo save नहीं हो पाई — phone की storage भरी है', 'alert');
            return;
        }
        this._ownWp = data;
        if (this.settings.wallpaper === OWN_WP) {
            // already wearing their photo: swap it in place
            this.applyTheme();
            this.haptic('success');
        } else {
            this.setLook({ dark: true, wallpaper: OWN_WP }, document.getElementById('wpOwn'));
        }
    }

    /** The photo at most `max` px on its long side, upright, as a data URL. */
    async shrinkPhoto(file, max) {
        const url = URL.createObjectURL(file);
        try {
            const img = await new Promise((resolve, reject) => {
                const i = new Image();
                i.onload = () => resolve(i);
                i.onerror = reject;
                i.src = url;   // the browser turns it upright from the camera's EXIF
            });
            const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
            const w = Math.max(1, Math.round(img.naturalWidth * scale));
            const h = Math.max(1, Math.round(img.naturalHeight * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, w, h);
            // smaller and smaller until it fits comfortably in storage
            for (const q of [0.82, 0.7, 0.55]) {
                let data = canvas.toDataURL('image/webp', q);
                if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/jpeg', q);
                if (data.length < 1_400_000 || q === 0.55) return data;
            }
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    /** The full photo for a wallpaper number (their own is a data URL), or null for Plain. */
    wallpaperSrc(n) {
        if (n === OWN_WP) return this.ownWallpaper();
        return Number.isInteger(n) && n >= 1 && n <= WALLPAPERS ? `assets/wallpapers/${n}.webp` : null;
    }

    /**
     * Change theme and/or wallpaper, smoothly on a phone. The sheet answers on
     * the tap itself (the pill and the ring move at once). A new photo is
     * decoded off the main thread first, so the switch is one quick frame, and
     * the old photo then fades out over the new one: only the photo layer
     * animates. (It used to be a View Transition circle: the browser
     * photographs the whole screen twice and animates it, smooth on a PC, a
     * stutter in a phone's WebView.)
     * afterGlide (the Light/Dark pill): switching the theme restyles and
     * repaints the whole app, so it waits until the pill has glided across;
     * done on the pill's first frame, it made the pill stutter on phones.
     */
    async setLook({ dark, wallpaper }, { afterGlide = false } = {}) {
        if (dark === this.settings.dark && wallpaper === this.settings.wallpaper) return;
        this.tick();
        const token = this._lookToken = (this._lookToken || 0) + 1;
        this.renderLook({ dark, wallpaper });

        const waits = [];
        if (afterGlide) waits.push(new Promise(r => setTimeout(r, 300)));
        const src = this.wallpaperSrc(wallpaper);
        if (src && wallpaper !== this.settings.wallpaper) {
            const img = new Image();
            img.src = src;
            waits.push(Promise.race([img.decode().catch(() => { }), new Promise(r => setTimeout(r, 700))]));
        }
        if (waits.length) {
            await Promise.all(waits);
            if (token !== this._lookToken) return;   // a newer tap won
        }

        const layer = document.getElementById('wpLayer');
        const wasPhoto = !!this.settings.wallpaper, oldPhoto = layer?.style.backgroundImage || '';
        this.settings.dark = dark;
        this.settings.wallpaper = wallpaper;
        this.applyTheme();
        this.save();

        const calm = this.settings.batterySaver || matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (calm || !layer || !wallpaper || typeof layer.animate !== 'function') return;
        if (wasPhoto && oldPhoto && oldPhoto !== layer.style.backgroundImage) {
            // photo to photo: the old one, laid over the new, fades away
            const ghost = layer.cloneNode(false);
            ghost.removeAttribute('id');
            ghost.style.backgroundImage = oldPhoto;
            layer.after(ghost);
            ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: 'ease-out' })
                .finished.then(() => ghost.remove(), () => ghost.remove());
        } else if (!wasPhoto) {
            // from Plain: the photo fades up
            layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' });
        }
    }

    /** Today / Malas / This week strip + the hero mala on Home. */
    /*
     * Removed: updateHomeStats(). Home no longer carries any counts — today's
     * total lives on Counter, the all-time total on History and in Insights.
     * The hero shows the naam and its status, nothing else.
     */


    /** Runs at every launch too — so it never toasts; the switch's handler does. */
    applyBatterySaver() {
        document.body.classList.toggle('battery-saver', this.settings.batterySaver);
        if (this.settings.batterySaver) this.malaExperience?.cancel();
        this.holoMala?.wake();   // stills or resumes the holo mala
    }

    /** All the naams, in a sheet from the bottom (Home's naam, tapped). */
    openNaamSheet() {
        this.vib();
        document.getElementById('naamSheet')?.classList.add('show');
    }

    closeNaamSheet(after = 0) {
        clearTimeout(this._naamSheetClose);
        this._naamSheetClose = setTimeout(() => document.getElementById('naamSheet')?.classList.remove('show'), after);
    }

    /** Older callers still ask for the picker: it's the sheet now. */
    scrollToNaamPicker() {
        this.openNaamSheet();
    }

    applySoundSetting() {
        if (this.soundPreviewRow) {
            this.soundPreviewRow.classList.toggle('hide', !this.settings.sound);
        }
        // the panel changes the sheet's height — recheck the "more below" fade
        this.updateScrollHint?.();
    }

    /**
     * Volume % → player gain. Must match OverlayService.naamGain() so the web
     * preview and the real reminder agree: 10–100% spread across 30 dB.
     */
    naamGain() {
        const pct = Math.max(10, Math.min(100, this.settings.volume || 100));
        return Math.pow(10, (pct - 100) * 0.015);
    }

    applyVolume() {
        const v = Math.max(10, Math.min(100, this.settings.volume || 100));
        // share of the track that's filled — the slider starts at 10, not 0
        const p = (v - 10) / 90;
        if (this.volumeSlider) {
            this.volumeSlider.value = v;
            this.volumeSlider.style.setProperty('--pct', (p * 100).toFixed(1) + '%');
        }
        if (this.volumeVal) this.volumeVal.textContent = v + '%';
    }

    /** The service reads volume from its own prefs, so hand it over on change and at launch. */
    async syncVolumeNative() {
        if (!this.isNative || !this.OverlayReminder?.setVolume) return;
        try { await this.OverlayReminder.setVolume({ volume: this.settings.volume || 100 }); }
        catch (e) { /* older native build without setVolume — plays at full volume */ }
    }

    /**
     * Repeat the naam for as long as the popup is up, but never cut a chant in
     * half. Native looping just chops whenever the popup closes, which sounds
     * broken unless the file length happens to divide the popup duration — so
     * we loop manually and only start another pass if a whole one still fits.
     */
    playNaamSound() {
        const audio = this.naamAudio[this.settings.naam];
        if (!audio) return; // No sound for this naam — don't play anything, no fallback

        const endsAt = Date.now() + this.settings.duration * 1000;
        audio.loop = false;
        audio.onended = () => {
            const len = (audio.duration || 0) * 1000;
            if (len && Date.now() + len <= endsAt) {
                audio.currentTime = 0;
                audio.play().catch(() => { });
            }
        };

        audio.volume = this.naamGain();
        audio.currentTime = 0;
        audio.play().catch(e => console.log('Audio play failed:', e));
    }

    stopNaamSound() {
        for (const audio of Object.values(this.naamAudio)) {
            audio.onended = null;   // drop the repeat handler or it keeps going
            if (!audio.paused) {
                audio.pause();
                audio.currentTime = 0;
            }
            audio.loop = false;
        }
    }

    /** @param quiet skip the toast — used when the slider is released */
    async previewNaamSound(quiet = false) {
        if (!quiet) this.vib();

        // On the phone, preview through the service's own player: alarm channel,
        // same gain. The <audio> element below uses media volume, which is often
        // muted while the alarm volume (what reminders use) is up.
        if (this.isNative && this.OverlayReminder?.previewSound) {
            try {
                const r = await this.OverlayReminder.previewSound({ naam: this.settings.naam });
                if (r?.played) {
                    if (!quiet) this.toast(this.settings.naam, 'volume');
                } else {
                    this.toast('इस नाम की आवाज़ नहीं है', 'volume');
                }
                return;
            } catch (e) { /* older native build — fall through to the web player */ }
        }

        const audio = this.naamAudio[this.settings.naam];
        if (audio) {
            this.stopNaamSound();
            audio.volume = this.naamGain();
            audio.currentTime = 0;
            audio.play().then(() => {
                if (!quiet) this.toast(this.settings.naam, 'volume');
            }).catch(e => {
                console.log('Preview failed:', e);
                this.toast('आवाज़ की file नहीं मिली', 'alert');
            });
        } else {
            this.toast('इस नाम की आवाज़ नहीं है', 'volume');
        }
    }

    apply() {
        this.currentNaam.textContent = this.settings.naam;
        this.popupNaam.textContent = this.settings.naam;
        this.fitNaamSize();
        this.naamGrid.querySelectorAll('.naam-btn').forEach(b => b.classList.toggle('active', b.dataset.naam === this.settings.naam));

        if (this.settings.customInterval) {
            this.intervalBtns().forEach(p => p.classList.toggle('active', p.dataset.val === 'custom'));
            this.customInterval.classList.remove('hide');
            this.customMinutes.value = this.settings.interval;
            this.markCustomDirty();
        } else {
            this.intervalBtns().forEach(p => p.classList.toggle('active', parseInt(p.dataset.val) === this.settings.interval));
            this.customInterval.classList.add('hide');
        }
        this.renderIntervalBig(false);

        this.durationRow.querySelectorAll('.seg-btn').forEach(p => p.classList.toggle('active', parseInt(p.dataset.val) === this.settings.duration));

        // Apply popup style
        document.getElementById('popupStyleRow')?.querySelectorAll('.seg-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.style === this.settings.popupStyle);
        });
        this.applyPopupStyle();

        this.vibToggle.checked = this.settings.vibration;
        this.themeBtn?.setAttribute('aria-pressed', String(this.settings.dark));
        if (this.batterySaverToggle) this.batterySaverToggle.checked = this.settings.batterySaver;
        if (this.soundToggle) this.soundToggle.checked = this.settings.sound;
        this.applySoundSetting();
        this.applyVolume();
        this.syncVolumeNative();   // prefs may be empty after a reinstall or update
        this.applyTheme();
        this.applyBatterySaver();
        this.applyMalaStyle();
        this.renderIntervalTile();
        this.renderDayPlan();
        this.updateStatus();
        this.updateBtn();
    }

    /**
     * Auto-scale the naam by length. Publishes a single --naam-fit multiplier,
     * consumed by .hero-naam against a 64px base. (The counter and history
     * surfaces size themselves independently — they do not read this.)
     */
    fitNaamSize() {
        const naam = this.settings.naam;
        // Matras and other combining marks stack onto the preceding letter — they
        // cost no width, so counting them makes short naams shrink for no reason
        // (कृष्ण is 5 code units but only 3 letters wide).
        const len = naam.replace(/[ऀ-ःऺ-ॏ॑-ॗॢॣ]/g, '').length;
        // A long naam of several words goes on two even lines (राधा वल्लभ /
        // श्री हरिवंश): on one line it had to shrink to ~38px and looked slight
        // in all that space; split, each line carries ~50px, near राम's presence.
        const words = naam.trim().split(/\s+/);
        const twoLines = len > 13 && words.length > 1;

        let fit;
        if (len <= 4) fit = 1;          // राम, कृष्ण, राधा, शिव, वाहेगुरु
        else if (len <= 8) fit = .62;   // सांब सदाशिव
        else if (len <= 13) fit = .55;  // medium-long custom naams
        else fit = twoLines ? .8 : .6;  // राधा वल्लभ श्री हरिवंश

        document.documentElement.style.setProperty('--naam-fit', fit);
        // a longer naam needs the whole row: the faint neighbours step out
        document.getElementById('heroCard')?.classList.toggle('solo', fit < 1);

        // …and never wider than the card: .hero-naam caps its size at --naam-cap
        // cqw, worked out from the naam's real width, so a long naam stays on one
        // line instead of wrapping. It fills at most 80% of the card's inner
        // width (it was 94%): the glass card curves down at its rim, and a naam
        // running right up to that curve looked squeezed against the edges.
        if (!this._naamProbe) {
            this._naamProbe = document.createElement('span');
            this._naamProbe.className = 'naam-probe';
            this._naamProbe.setAttribute('aria-hidden', 'true');
            document.body.appendChild(this._naamProbe);
            // first measure may run before Rozha has loaded
            document.fonts?.ready.then(() => this.fitNaamSize());
        }
        const widthAt100 = text => {
            this._naamProbe.textContent = text;
            return this._naamProbe.getBoundingClientRect().width;
        };
        let lines = [naam];
        if (twoLines) {
            // break at the space that leaves the two lines most even
            let best = Infinity;
            for (let i = 1; i < words.length; i++) {
                const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
                const wider = Math.max(widthAt100(a), widthAt100(b));
                if (wider < best) { best = wider; lines = [a, b]; }
            }
        }
        // the cap is set by the wider line, so neither one wraps again
        const w = Math.max(...lines.map(widthAt100));
        if (w) document.documentElement.style.setProperty('--naam-cap', (8000 / w).toFixed(2));
        const hero = this.currentNaam;
        if (hero) {
            hero.textContent = lines[0];
            if (lines[1]) hero.append(document.createElement('br'), lines[1]);
            hero.classList.toggle('two-lines', lines.length > 1);
        }

        const counterNaam = document.getElementById('counterNaam');
        if (counterNaam) counterNaam.textContent = naam;
        this.fitHomeHero();   // a longer naam needs less height, a shorter one more
    }

    // === COUNTER SYSTEM (Today Only) ===

    /** Beads (mala.js) or Ring (the gold SVG). The retired fur/wood/cloud looks become Beads. */
    applyMalaStyle() {
        const styles = window.CounterStage?.styles || [];
        if (!styles.some(s => s.id === this.settings.malaStyle)) this.settings.malaStyle = styles[0]?.id || 'simple';
        this.malaExperience?.setStyle(this.settings.malaStyle, this.loadCounter().count);
        this.renderStyleButton();
        this.renderStyleSheet();
    }

    /* ============ COUNTER STYLE PICKER ============
       One header button (the current look's icon) opens a sheet of cards built
       from CounterStage's registry — so a new look appears here by registering,
       with nothing to add to this file. */

    /** The header button wears the current look's icon. */
    renderStyleButton() {
        const btn = document.getElementById('counterStyleBtn');
        const style = (window.CounterStage?.styles || []).find(s => s.id === this.settings.malaStyle);
        if (!btn || !style) return;
        btn.querySelector('.style-ic use')?.setAttribute('href', '#' + style.icon);
        btn.setAttribute('aria-label', `Counter style: ${style.name}`);
    }

    openStyleSheet() {
        this.buildStyleSheet();
        this.renderStyleSheet();
        document.getElementById('styleSheet')?.classList.add('show');
    }

    /** The cards, built once from the registry. */
    buildStyleSheet() {
        if (this._styleSheetBuilt) return;
        const grid = document.getElementById('styleGrid');
        if (!grid) return;
        this._styleSheetBuilt = true;
        const styles = window.CounterStage?.styles || [];
        const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

        styles.forEach(s => {
            const card = document.createElement('button');
            card.className = 'style-card';
            card.dataset.style = s.id;
            card.innerHTML = `<span class="style-prev"><svg class="ic"><use href="#${esc(s.icon)}" /></svg></span>
                <span class="style-name">${esc(s.name)}</span>
                <span class="style-tick"><svg class="ic"><use href="#i-check" /></svg></span>`;
            card.addEventListener('click', () => {
                if (this.settings.malaStyle === s.id) return;
                this.tick();
                this.settings.malaStyle = s.id;
                this.applyMalaStyle();
                this.saveImmediate();
            });
            grid.appendChild(card);
        });
    }

    /** Mark the current look. */
    renderStyleSheet() {
        document.querySelectorAll('#styleGrid .style-card').forEach(card => {
            const on = card.dataset.style === this.settings.malaStyle;
            card.classList.toggle('active', on);
            card.setAttribute('aria-pressed', String(on));
        });
    }

    /**
     * Mala progress as one arc plus a bead riding its tip. The markup is static
     * in index.html; this only moves the dash offset and the head bead.
     */
    renderMalaArc(progress, animate = true) {
        const arc = document.getElementById('malaArc');
        if (!arc) return;

        const C = 728.85;               // 2πr, r=116 — matches the CSS dasharray
        const offset = (C * (1 - progress / 108)).toFixed(2);

        // The gold is three strokes on the same circle (rim, body, ridge) —
        // they move as one. Wrapping back to 0 must not animate, or the arc
        // unwinds backwards.
        arc.closest('svg').querySelectorAll('.mala-layer').forEach(layer => {
            layer.style.transition = animate ? '' : 'none';
            layer.style.strokeDashoffset = offset;
        });
    }

    counterTap(e) {
        // Load & increment
        const counter = this.loadCounter();
        clearTimeout(this._malaCompleteT);
        counter.count++;
        const malaProgress = counter.count % 108;
        this.markJapDay();   // a tap is a jap — today counts toward the streak

        // Every bead gets a tick — this is the most tactile surface in the app
        // and feedback on each tap is what makes it feel like real beads.
        if (malaProgress === 0 && counter.count > 0) {
            // mala complete: a heavier, distinct pulse so you feel the milestone
            counter.malas++;
            this.toast('माला पूरी · ' + counter.malas, 'mala');
            this.spawnPetals(this._cBtn);
            this.haptic('success');
        } else {
            this.tick();
        }

        this.saveCounter(counter);
        this.malaExperience?.tap(counter.count);

        // Direct DOM updates (cached refs — no getElementById)
        if (this._cNum) this._cNum.textContent = counter.count;
        this.fitCounterNumber(counter.count);
        if (this._cSession) this._cSession.textContent = counter.count;
        if (this._cMalas) this._cMalas.textContent = counter.malas;
        if (this._cMala) this._cMala.textContent = malaProgress + ' / 108';

        // Advance the arc
        const svg = document.getElementById('malaSvg');

        if (malaProgress === 0) {
            // completed: flare the full ring, then snap back to empty un-animated
            this.renderMalaArc(108);
            if (svg) {
                svg.classList.remove('wave');
                void svg.getBoundingClientRect();
                svg.classList.add('wave');
                this._malaCompleteT = setTimeout(() => {
                    svg.classList.remove('wave');
                    this.renderMalaArc(this.loadCounter().count % 108, false);
                }, 950);
            }
        } else {
            this.renderMalaArc(malaProgress);
        }

        // Core pop + ripple
        if (this._cBtn) {
            this._cBtn.classList.remove('pop');
            void this._cBtn.offsetWidth;
            this._cBtn.classList.add('pop');
        }
        const rip = document.getElementById('malaRipple');
        if (rip) {
            rip.classList.remove('go');
            void rip.offsetWidth;
            rip.classList.add('go');
        }

        // Floating naam (throttled — max 1 at a time)
        if (!this._floatActive) {
            this._floatActive = true;
            this.spawnFloatNaam();
            setTimeout(() => { this._floatActive = false; }, 300);
        }
    }

    spawnFloatNaam() {
        const el = this._cFloat;
        if (!el) return;
        // Reset animation
        el.classList.remove('show');
        void el.offsetWidth;

        // Colour comes from the single accent in CSS — just text + drift here
        el.textContent = this.settings.naam;
        el.style.setProperty('--dx', ((Math.random() - 0.5) * 80) + 'px');

        // Trigger animation
        el.classList.add('show');
    }

    counterReset() {
        this.vib();
        clearTimeout(this._malaCompleteT);
        document.getElementById('malaSvg')?.classList.remove('wave');
        const counter = this.loadCounter();
        counter.count = 0;
        counter.malas = 0;
        this.saveCounter(counter);
        this.updateCounterUI();
        this.toast('Counter reset', 'reset');
    }

    updateCounterUI() {
        const counter = this.loadCounter();
        const count = counter.count;
        const malas = counter.malas;
        const malaProgress = count % 108;

        this.renderMalaArc(malaProgress, false);
        this.malaExperience?.sync(count);

        if (this._cNum) this._cNum.textContent = count;
        this.fitCounterNumber(count);
        // a fresh day is an empty ring with a 0 in it — say what to do instead
        if (this._cMala) this._cMala.textContent = count === 0 ? 'Tap to begin' : malaProgress + ' / 108';
        if (this._cSession) this._cSession.textContent = count;
        if (this._cMalas) this._cMalas.textContent = malas;

        const counterNaam = document.getElementById('counterNaam');
        if (counterNaam) counterNaam.textContent = this.settings.naam;

        document.getElementById('counterDropdown')?.querySelectorAll('.dd-item').forEach(b => {
            b.classList.toggle('active', b.dataset.naam === this.settings.naam);
        });
    }

    toggleCounterDropdown() {
        this.vib();
        const dd = document.getElementById('counterDropdown');
        if (dd) this.setCounterDropdown(dd.classList.contains('hide') || dd.classList.contains('closing'));
    }

    /**
     * Opens or closes the Counter's naam list. The chip's arrow flips with it;
     * the list unfolds from the chip with the naams arriving one after another
     * (--i staggers them) and folds back up before it's hidden.
     */
    setCounterDropdown(open) {
        const dd = document.getElementById('counterDropdown');
        if (!dd) return;
        const shown = !dd.classList.contains('hide') && !dd.classList.contains('closing');
        if (open === shown) return;
        const chip = document.getElementById('counterNaamCard');
        chip?.classList.toggle('open', open);
        chip?.setAttribute('aria-expanded', String(open));
        clearTimeout(this._ddClose);
        if (open) {
            // a naam added since last time joins the stagger
            [...dd.children].forEach((el, i) => el.style.setProperty('--i', i));
            dd.classList.remove('hide', 'closing');
        } else {
            dd.classList.add('closing');
            this._ddClose = setTimeout(() => {
                dd.classList.add('hide');
                dd.classList.remove('closing');
            }, 180);
        }
    }

    fitCounterNumber(count) {
        this._cNum?.style.setProperty('--mala-number-fit', Math.min(1, 3 / String(count).length));
    }

    selectCounterNaam(btn) {
        this.tick();
        // Update dropdown highlights
        document.getElementById('counterDropdown')?.querySelectorAll('.dd-item').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        // Close dropdown
        this.setCounterDropdown(false);

        // Sync with main settings
        const changed = this.settings.naam !== btn.dataset.naam;
        this.settings.naam = btn.dataset.naam;
        this.currentNaam.textContent = this.settings.naam;
        this.popupNaam.textContent = this.settings.naam;
        this.fitNaamSize();
        if (changed) this.swapCounterNaam();

        // Sync home grid too
        this.naamGrid.querySelectorAll('.naam-btn').forEach(b => b.classList.toggle('active', b.dataset.naam === this.settings.naam));

        this.save();
        this.updateNative();
        this.updateCounterUI();
    }

    /** Get today's date string in local timezone (YYYY-MM-DD) */
    _today() {
        return this._dateKey(new Date());
    }

    /** A date → 'YYYY-MM-DD', the counter archive's key. */
    _dateKey(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    /** Japs counted on the Counter on one day: today's live count, or the archive's. */
    countedOn(d) {
        const today = this.loadCounter();        // first: a new day files yesterday away
        const key = this._dateKey(d);
        if (key === today.date) return { count: today.count || 0, malas: today.malas || 0 };
        const day = this.loadCounterHistory()[key];
        return { count: day?.count || 0, malas: day?.malas || 0 };
    }

    /** Counted japs, Monday to Sunday of this week — beside the reminders' weeklyData. */
    countedWeek() {
        const now = new Date();
        const dow = (now.getDay() + 6) % 7;
        return Array.from({ length: 7 }, (_, i) => {
            if (i > dow) return 0;
            const d = new Date(now);
            d.setDate(now.getDate() - (dow - i));
            return this.countedOn(d).count;
        });
    }

    /** Every jap counted on the Counter — the archived days plus today so far. */
    countedAllTime() {
        const today = this.loadCounter();
        const hist = this.loadCounterHistory();
        return Object.keys(hist).reduce((n, k) => n + (hist[k].count || 0), 0) + (today.count || 0);
    }

    /**
     * Day-keyed archive of finished days: { 'YYYY-MM-DD': { count, malas } }.
     * Without it a day's malas were simply discarded at midnight — loadCounter()
     * handed back a zeroed object and the previous day was gone for good. Malas
     * accumulated over time is the one number a japa practice actually builds.
     */
    loadCounterHistory() {
        try {
            const saved = localStorage.getItem('naamjaap_counter_history');
            if (saved) return JSON.parse(saved) || {};
        } catch (e) { console.log('Failed to load counter history', e); }
        return {};
    }

    /** File a finished day away. Keeps about a year; unbounded growth is not free. */
    archiveCounterDay(day) {
        if (!day || !day.date) return;
        if (!day.count && !day.malas) return;   // nothing worth keeping

        const hist = this.loadCounterHistory();
        hist[day.date] = { count: day.count || 0, malas: day.malas || 0 };

        const keys = Object.keys(hist).sort();
        while (keys.length > 400) delete hist[keys.shift()];

        try {
            localStorage.setItem('naamjaap_counter_history', JSON.stringify(hist));
        } catch (e) { console.log('Could not archive counter day', e); }
    }

    /** Lifetime malas — everything archived, plus whatever today has so far. */
    lifetimeMalas() {
        // loadCounter() first: on the first call of a new day it archives the
        // previous one, and reading the history before that would miss it
        const today = this.loadCounter();
        const hist = this.loadCounterHistory();
        const past = Object.keys(hist).reduce((n, k) => n + (hist[k].malas || 0), 0);
        return past + (today.malas || 0);
    }

    loadCounter() {
        const today = this._today();
        // Use in-memory cache if same day
        if (this._counterCache && this._counterCache.date === today) return this._counterCache;
        try {
            const saved = localStorage.getItem('naamjaap_counter');
            if (saved) {
                const data = JSON.parse(saved);
                if (data.date === today) {
                    this._counterCache = data;
                    return data;
                }
                // a different day is sitting in storage — file it before we replace
                // it, or those malas vanish the moment the date rolls over
                this.archiveCounterDay(data);
            }
        } catch (e) { }
        // New day or no data — fresh counter
        this._counterCache = { date: today, count: 0, malas: 0 };
        return this._counterCache;
    }

    saveCounter(counter) {
        counter.date = this._today();
        this._counterCache = counter;
        localStorage.setItem('naamjaap_counter', JSON.stringify(counter));
    }

    // Debounced save for settings - reduces battery drain from frequent writes
    save() {
        if (this._saveTimeout) clearTimeout(this._saveTimeout);
        this._saveTimeout = setTimeout(() => {
            localStorage.setItem('naamjaap', JSON.stringify({
                ...this.settings,
                running: this.running
            }));
            this._saveTimeout = null;
        }, 500); // Batch writes within 500ms
    }

    // Force immediate save (for critical state like running status)
    saveImmediate() {
        if (this._saveTimeout) clearTimeout(this._saveTimeout);
        localStorage.setItem('naamjaap', JSON.stringify({
            ...this.settings,
            running: this.running
        }));
    }

    load() {
        try {
            const s = localStorage.getItem('naamjaap');
            if (s) {
                const data = JSON.parse(s);
                this.settings = { ...this.settings, ...data };
                // retired styles move to their nearest replacement (matches
                // OverlayService.style()); anything else unknown → whisper
                const retired = {
                    cascade: 'veil', letters: 'veil',
                    bloom: 'ember', glow: 'ember', gold: 'ember',
                    rainbow: 'aurora'
                };
                if (!this.POPUP_STYLES.includes(this.settings.popupStyle)) {
                    this.settings.popupStyle = retired[this.settings.popupStyle] || 'whisper';
                }
                // the schedule's fields one by one, so a partial save can't lose the hours
                const plan = data.schedule || {};
                const minute = (v, d) => (Number.isInteger(v) && v >= 0 && v < 1440 ? v : d);
                this.settings.schedule = {
                    on: plan.on === true,
                    start: minute(plan.start, 6 * 60),
                    end: minute(plan.end, 22 * 60),
                    // hours that were ever on were chosen by someone
                    set: plan.set === true || plan.on === true
                };
                // Don't restore running state here, we check it properly in checkRunningStatus
            }
        } catch (e) { }
        // Load history data
        this.loadHistory();
        this.rateState();          // the rating clock starts the first time the app opens
        // Load streak data
        this.loadStreak();
    }

    // Gold ember burst (shape is drawn in CSS — no emoji glyphs)
    spawnPetals(anchor) {
        const btn = anchor || this.actionBtn;
        const rect = btn.getBoundingClientRect();
        // Fallback if button is hidden (display:none returns all zeros)
        const centerX = rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth / 2;
        const centerY = rect.height > 0 ? rect.top + rect.height / 2 : window.innerHeight / 2;

        for (let i = 0; i < 12; i++) {
            const petal = document.createElement('div');
            petal.className = 'petal';
            petal.style.left = (centerX + (Math.random() - 0.5) * 60) + 'px';
            petal.style.top = centerY + 'px';
            petal.style.setProperty('--drift', (Math.random() - 0.5) * 120 + 'px');
            petal.style.animationDelay = (Math.random() * 0.3) + 's';
            petal.style.animationDuration = (1.3 + Math.random() * 0.7) + 's';
            document.body.appendChild(petal);
            setTimeout(() => petal.remove(), 2600);
        }
    }

    // Animated number counter
    animateCounter(el, target) {
        const duration = 1000;
        const start = performance.now();
        const from = 0;

        const easeOutQuart = t => 1 - Math.pow(1 - t, 4);

        const step = (now) => {
            const elapsed = now - start;
            const progress = Math.min(elapsed / duration, 1);
            const current = Math.floor(from + (target - from) * easeOutQuart(progress));
            el.textContent = current.toLocaleString();
            if (progress < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    }

    /* ============ STREAK ============
       A day counts if it had any jap: a reminder that actually fired (the
       service keeps that list, see syncJapDays) or a counter tap (kept here).
       It used to count only days Start was pressed — so someone with reminders
       running all week fell to a 0-day streak after two days. */

    dayKey(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    /** Days practised on this side (counter taps, browser reminders), oldest first. */
    loadJapDays() {
        return (localStorage.getItem('naamjaap_days') || '').split(',').filter(Boolean);
    }

    /** Mark today as practised. Cheap to call on every tap — writes once a day. */
    markJapDay() {
        const today = this._today();
        if (this._markedDay === today) return;
        const days = this.loadJapDays();
        if (days[days.length - 1] !== today) {
            days.push(today);
            localStorage.setItem('naamjaap_days', days.slice(-400).join(','));
        }
        this._markedDay = today;
    }

    /** Days the service saw a reminder fire. Older native builds don't report them. */
    async syncJapDays() {
        if (!this.isNative || !this.OverlayReminder) return;
        try {
            const data = await this.OverlayReminder.getHistory();
            if (data && typeof data.japDays === 'string') {
                this.nativeDays = data.japDays.split(',').filter(Boolean);
            }
        } catch (e) { }
    }

    /**
     * Consecutive days with a jap, ending today — or ending yesterday if today
     * simply hasn't had one yet, so the streak doesn't vanish every morning.
     */
    refreshStreak() {
        const days = new Set([...this.loadJapDays(), ...(this.nativeDays || [])]);
        const d = new Date();
        if (!days.has(this.dayKey(d))) d.setDate(d.getDate() - 1);
        let n = 0;
        while (days.has(this.dayKey(d))) {
            n++;
            d.setDate(d.getDate() - 1);
        }
        this.streak.currentStreak = n;
        return n;
    }

    /** Keeps the streak current for History and Insights (Home no longer shows it). */
    updateStreakUI() {
        this.refreshStreak();
    }

    /**
     * One-time carry-over from the old Start-based streak, so nobody's streak
     * drops to zero the day this update lands: its days become real entries.
     */
    loadStreak() {
        if (localStorage.getItem('naamjaap_days') !== null) return;
        try {
            const old = JSON.parse(localStorage.getItem('naamjaap_streak') || 'null');
            const days = [];
            if (old && old.lastJaapDate && old.currentStreak > 0) {
                const [y, m, dd] = old.lastJaapDate.split('-').map(Number);
                const d = new Date(y, m - 1, dd);
                for (let i = 0; i < Math.min(old.currentStreak, 400); i++) {
                    days.unshift(this.dayKey(d));
                    d.setDate(d.getDate() - 1);
                }
            }
            localStorage.setItem('naamjaap_days', days.join(','));
        } catch (e) { console.log('Failed to migrate streak', e); }
    }

    // In-App Update check
    async checkForUpdate() {
        if (!this.isNative || !this.InAppUpdate) return;

        try {
            const result = await this.InAppUpdate.checkForUpdate();
            console.log('Update check result:', result);

            if (!result.updateAvailable) return;

            // If update is stale (3+ days old), force immediate update
            if (result.stalenessDays >= 3 && result.immediateUpdateAllowed) {
                try {
                    await this.InAppUpdate.startUpdate({ type: 'immediate' });
                } catch (e) {
                    console.log('Immediate update failed, showing modal', e);
                    this.showUpdateModal();
                }
                return;
            }

            // Otherwise show a friendly update modal
            this.showUpdateModal();
        } catch (e) {
            console.log('Update check failed:', e);
        }
    }

    // === WHAT'S NEW ===
    // Once, the first launch after updating into this release: the same rainbow
    // card as the update popup, the new things as two rows, and a button that
    // goes straight to the first. Marked seen as it shows, so it never repeats —
    // not even if the app is closed with it open.

    whatsNewSeen() {
        try { return JSON.parse(localStorage.getItem('naamjaap_whatsnew')) || { at: 0 }; }
        catch (e) { return { at: 0 }; }
    }

    markWhatsNewSeen() {
        try { localStorage.setItem('naamjaap_whatsnew', JSON.stringify({ id: WHATS_NEW_ID, at: Date.now() })); } catch (e) { }
    }

    maybeShowWhatsNew() {
        if (this.whatsNewSeen().id === WHATS_NEW_ID) return;
        // never over the tour, another sheet or a reminder — it waits for the next launch
        if (this._tour || document.querySelector('.modal.show, #intro.show') || this.popup?.classList.contains('show')) return;
        this.markWhatsNewSeen();
        this.showWhatsNew();
    }

    showWhatsNew() {
        if (!document.getElementById('whatsNewModal')) {
            const modal = document.createElement('div');
            modal.id = 'whatsNewModal';
            modal.className = 'modal pop';
            modal.innerHTML = `
                <div class="modal-backdrop" id="whatsNewBackdrop"></div>
                <div class="modal-content update-modal whats-new">
                    <span class="update-bow" aria-hidden="true"></span>
                    <h3>नया क्या है</h3>
                    <div class="wn-list">
                        <div class="wn-row">
                            <span class="wn-ic"><svg class="ic"><use href="#i-spark" /></svg></span>
                            <span class="wn-text"><b>नया रूप</b><span>पूरा app नए design में — साफ़, सुंदर और आसान</span></span>
                        </div>
                        <div class="wn-row">
                            <span class="wn-thumb" style="background-image:url(assets/wallpapers/thumb-1.webp)"></span>
                            <span class="wn-text"><b>Wallpapers</b><span>ऊपर चाँद वाले button से अपनी पसंद चुनें</span></span>
                        </div>
                        <div class="wn-row">
                            <span class="wn-ic"><svg class="ic"><use href="#i-mic" /></svg></span>
                            <span class="wn-text"><b>अपनी आवाज़ में नाम</b><span>Add your own में My voice चुनकर record करें</span></span>
                        </div>
                    </div>
                    <button class="cta" id="whatsNewTry">Wallpaper देखें</button>
                    <button class="wl-later" id="whatsNewLater">बाद में</button>
                </div>
            `;
            document.body.appendChild(modal);
            const close = () => modal.classList.remove('show');
            document.getElementById('whatsNewBackdrop').addEventListener('click', close);
            document.getElementById('whatsNewLater').addEventListener('click', close);
            document.getElementById('whatsNewTry').addEventListener('click', () => {
                this.tick();
                close();
                setTimeout(() => this.openLook(), 260);   // let the card shrink away first
            });
        }
        document.getElementById('whatsNewModal').classList.add('show');
    }

    showUpdateModal() {
        // Create update modal if it doesn't exist
        if (!document.getElementById('updateModal')) {
            const modal = document.createElement('div');
            modal.id = 'updateModal';
            // a small card in the middle of the screen: a soft rainbow across its
            // upper right, the title, and the line that gets people to update
            modal.className = 'modal pop';
            modal.innerHTML = `
                <div class="modal-backdrop" id="updateBackdrop"></div>
                <div class="modal-content update-modal">
                    <span class="update-bow" aria-hidden="true"></span>
                    <h3>नया update आया है</h3>
                    <p class="modal-desc">Naam Jap का नया version तैयार है —<br>बेहतर और ज़्यादा भरोसेमंद।</p>
                    <button class="cta" id="updateNowBtn">Update करें</button>
                    <button class="wl-later" id="updateLaterBtn">बाद में</button>
                </div>
            `;
            document.body.appendChild(modal);

            document.getElementById('updateNowBtn').addEventListener('click', async () => {
                this.vib();
                // They asked for it now, so Play's full-screen update: it downloads,
                // installs and reopens the app. The background (flexible) kind only
                // downloads — it then waits for an install step that never came, so
                // a tap here could leave them on the old version. Flexible is only
                // the fallback, then the Play Store page itself.
                try {
                    await this.InAppUpdate.startUpdate({ type: 'immediate' });
                } catch (e) {
                    try {
                        await this.InAppUpdate.startUpdate({ type: 'flexible' });
                    } catch (e2) {
                        // a bare market:// link went to other stores
                        try { await this.OverlayReminder?.openStore(); }
                        catch (err) { window.open('https://play.google.com/store/apps/details?id=com.naamjaap.app', '_blank'); }
                    }
                }
                this.hideUpdateModal();
            });

            document.getElementById('updateLaterBtn').addEventListener('click', () => {
                this.hideUpdateModal();
            });

            document.getElementById('updateBackdrop').addEventListener('click', () => {
                this.hideUpdateModal();
            });
        }

        document.getElementById('updateModal').classList.add('show');
    }

    hideUpdateModal() {
        document.getElementById('updateModal')?.classList.remove('show');
    }

    /**
     * @param icon a sprite name — check, alert, bell, battery, volume, trash,
     *             reset, stop-fill, mala, info… Icons, never emoji: emoji render
     *             differently on every phone and made the app look improvised.
     */
    toast(msg, icon = null) {
        document.querySelectorAll('.toast').forEach(t => t.remove());
        const t = document.createElement('div');
        t.className = 'toast';
        if (icon) {
            // a done thing ticks green, a warning goes red, the rest stay ink
            const tone = icon === 'check' ? ' ok' : icon === 'alert' ? ' bad' : '';
            t.insertAdjacentHTML('afterbegin', `<span class="toast-badge${tone}"><svg class="ic toast-ic"><use href="#i-${icon}" /></svg></span>`);
            t.classList.add(icon === 'alert' ? 'warn' : 'has-ic');
        }
        const span = document.createElement('span');
        span.textContent = msg;
        t.appendChild(span);
        document.body.appendChild(t);
        requestAnimationFrame(() => t.classList.add('show'));
        // a confirmation is a glance; a warning stays long enough to read
        const stay = icon === 'check' ? 1500 : 2200;
        setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, stay);
    }
    // === CUSTOM NAAM SYSTEM ===

    showCustomNaamModal() {
        const modal = document.getElementById('customNaamModal');
        const input = document.getElementById('customNaamInput');
        const deleteBtn = document.getElementById('deleteCustomNaam');

        input.value = this.customNaam?.naam || '';
        deleteBtn.classList.toggle('hide', !this.customNaam);

        // The sheet edits a draft of the sound; Save commits it, closing drops it.
        // A saved sound shows as the player, ready to hear or redo.
        const source = this.customNaam?.soundSource || 'mp3';
        this._voice = this.customNaam?.soundBase64
            ? {
                b64: this.customNaam.soundBase64, source,
                naam: this.customNaam.naam, voice: source === 'rec' ? 'mine' : this.customNaam.soundVoice,
            }
            : null;
        document.getElementById('customNaamSound').value = '';
        this.pickVoice(this._voice?.voice || localStorage.getItem('naamjaap_voice') || 'maharaj', true);
        this.renderVoice();

        modal?.classList.add('show');
    }

    hideCustomNaamModal() {
        this.cancelRecording();
        this.stopVoicePreview();
        document.getElementById('customNaamModal')?.classList.remove('show');
    }

    onCustomSoundSelected(e) {
        const file = e.target.files?.[0];
        if (!file) return;

        // Validate file size (max 500KB for localStorage)
        if (file.size > 512000) {
            this.toast('File बहुत बड़ी है (max 500KB) — छोटी clip चुनें', 'alert');
            e.target.value = '';
            return;
        }

        // Read as base64
        const reader = new FileReader();
        reader.onload = () => {
            this._voice = { b64: reader.result, source: 'mp3', naam: null };
            this.renderVoice();
        };
        reader.onerror = () => {
            this.toast('File पढ़ी नहीं जा सकी', 'alert');
        };
        reader.readAsDataURL(file);
    }

    // === MAKE VOICE ===
    // The naam is spoken once by the voice server (voice-server/, ElevenLabs
    // behind it) and kept on the phone like an uploaded MP3 — reminders play it
    // offline from then on. Only the naam text and a random install id are sent.

    /** A random id for this install, so the server can hold each phone to its voices a day (30). */
    voiceDeviceId() {
        let id = localStorage.getItem('naamjaap_device');
        if (!id) {
            id = (crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
            localStorage.setItem('naamjaap_device', id);
        }
        return id;
    }

    /**
     * Who says the naam — keys match VOICES in voice-server/wrangler.toml. A voice
     * already made by the other one says it in the wrong voice, so it goes and
     * Make voice comes back (not remade on its own: flipping to compare would
     * spend the day's voices). "mine" is My voice — Record takes Make voice's
     * place, and a recording goes the same way when another voice is picked.
     * quiet: setting it up as the sheet opens.
     */
    pickVoice(key, quiet = false) {
        const btns = [...document.querySelectorAll('#voicePick .seg-btn')];
        if (!btns.some(b => b.dataset.voice === key)) key = btns[0]?.dataset.voice;
        btns.forEach(b => b.classList.toggle('active', b.dataset.voice === key));
        this._voicePick = key;
        document.getElementById('voiceMakeRow')?.classList.toggle('mine', key === 'mine');
        if (quiet) return;
        localStorage.setItem('naamjaap_voice', key);
        this.vib();
        if (key !== 'mine') this.cancelRecording();
        if ((this._voice?.source === 'ai' || this._voice?.source === 'rec') && this._voice.voice !== key) {
            this.stopVoicePreview();
            this._voice = null;
            this.renderVoice();
        }
    }

    /** Make voice ⇄ player, and which actions make sense right now. */
    renderVoice() {
        const naam = document.getElementById('customNaamInput')?.value.trim();
        const make = document.getElementById('makeVoiceBtn');
        const player = document.getElementById('voicePlayer');
        const has = !!this._voice;
        const source = this._voice?.source;
        // an uploaded MP3 has its own voice — the picker steps aside
        document.getElementById('voicePick').classList.toggle('hide', source === 'mp3');
        document.getElementById('voiceMakeRow').classList.toggle('hide', has);
        player.classList.toggle('hide', !has);
        make.disabled = !naam;
        // an AI voice is made again and a recording is said again; an uploaded MP3 can only be taken off
        document.getElementById('voiceRedoBtn').textContent = source === 'ai' || source === 'rec' ? 'Redo' : 'Remove';
        const wave = document.getElementById('voiceWave');
        if (!wave.childElementCount) {
            const heights = [30, 52, 80, 60, 100, 70, 45, 90, 62, 36, 72, 95, 55, 40, 76, 50, 32, 62, 86, 50, 36, 26];
            const bars = heights.map(h => `<i style="height:${h}%"></i>`).join('');
            wave.innerHTML = `<div class="bars">${bars}</div><div class="bars lit">${bars}</div>`;
        }
        wave.style.setProperty('--p', 0);
    }

    onCustomNaamTyped() {
        // a made voice says the old words — once the naam changes, it goes
        const naam = document.getElementById('customNaamInput').value.trim();
        if (this._voice?.source === 'ai' && naam !== this._voice.naam) {
            this.stopVoicePreview();
            this._voice = null;
        }
        this.renderVoice();
    }

    /** @param take Redo's count — steps to the next Google voice (the server ignores it for ElevenLabs) */
    async makeVoice(take = 0) {
        if (this._voicePick === 'mine') return;   // My voice is recorded, never made
        const naam = document.getElementById('customNaamInput').value.trim();
        if (!naam) { this.toast('पहले नाम लिखें', 'alert'); return; }

        const voice = this._voicePick;
        const btn = document.getElementById('makeVoiceBtn');
        const label = document.getElementById('makeVoiceLabel');
        btn.classList.add('busy');
        label.textContent = 'Making voice…';
        this.vib();

        try {
            // the server first: a saved copy, the cloned voice, or Google's backup.
            // Offline, or no server, goes straight to the phone's own voice.
            let made = null;
            if (VOICE_SERVER && navigator.onLine !== false) {
                const r = await this.serverVoice(naam, voice, take);
                if (r.status === 400) { this.toast('इस नाम की आवाज़ नहीं बन सकती', 'alert'); return; }
                made = r.b64 ? r : null;
            }
            // the server couldn't (voices off, today's limit, no internet, too
            // slow): the phone says it itself — offline, free, always there
            let onPhone = false;
            if (!made) {
                made = await this.phoneVoice(naam, voice);
                onPhone = !!made;
            }
            if (!made) return;   // phoneVoice already said why

            // typed on, or switched voice, while it was being made? then it's stale
            if (document.getElementById('customNaamInput').value.trim() !== naam || this._voicePick !== voice) return;
            this._voice = { b64: made.b64, source: 'ai', naam, voice, engine: made.engine, take };
            this.renderVoice();
            this.toggleVoicePreview();
            if (onPhone) this.toast('Phone की आवाज़ में बना — बाद में Redo करके असली आवाज़ बना सकते हैं', 'phone');
        } finally {
            btn.classList.remove('busy');
            label.textContent = 'Make voice';
        }
    }

    /**
     * Asks the voice server. → { b64, engine } on success ("eleven": the cloned
     * voice, "google": its backup), else { status } — the HTTP status, or 0 for
     * no internet / no answer in 20 s.
     */
    async serverVoice(naam, voice, take = 0) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 20000);
        try {
            const res = await fetch(`${VOICE_SERVER}/voice`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ naam, voice, take, device: this.voiceDeviceId() }),
                signal: ctrl.signal,
            });
            if (!res.ok) return { status: res.status };
            const b64 = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = reject;
                res.blob().then(blob => reader.readAsDataURL(blob), reject);
            });
            return { b64, engine: res.headers.get('X-Voice-Engine') || 'eleven' };
        } catch (e) {
            return { status: 0 };
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * The last backup: the phone's own Hindi text-to-speech says the naam into a
     * file (OverlayReminderPlugin.speakNaamToFile). → { b64, engine: "phone" },
     * or null once the user has been told why not.
     */
    async phoneVoice(naam, voice) {
        if (!this.isNative || !this.OverlayReminder?.speakNaamToFile) {
            this.toast('अभी आवाज़ नहीं बन पाई — My voice में record करें', 'alert');
            return null;
        }
        let r;
        try { r = await this.OverlayReminder.speakNaamToFile({ naam, voice }); }
        catch (e) { r = { ok: false, error: 'failed' }; }
        if (r?.ok && r.b64) return { b64: r.b64, engine: 'phone' };
        if (r?.error === 'no_hindi') {
            // the phone's voice engine has no Hindi yet: take them to where it downloads
            this.toast('Phone में Hindi आवाज़ download करें, फिर Make voice दबाएँ', 'alert');
            this.OverlayReminder.openVoiceDataSettings?.().catch(() => { });
        } else {
            this.toast('अभी आवाज़ नहीं बन पाई — My voice में record करें', 'alert');
        }
        return null;
    }

    redoVoice() {
        const was = this._voice?.source;
        // a Google voice steps to the next one in its list; anything else starts over
        const next = this._voice?.engine === 'google' ? (this._voice.take || 0) + 1 : 0;
        this.stopVoicePreview();
        this._voice = null;
        document.getElementById('customNaamSound').value = '';
        this.renderVoice();
        this.vib();
        if (was === 'ai') this.makeVoice(next);
        else if (was === 'rec') this.startRecording();
    }

    // === RECORD YOUR OWN ===
    // The naam in their own voice — or a mother's, a Guru ji's. The mic is asked
    // for only here, on the tap, never at launch (Capacitor's WebChromeClient
    // turns getUserMedia into the Android RECORD_AUDIO prompt). The take is
    // decoded, trimmed of the silence around it, levelled, and written as a small
    // mono WAV — every Android MediaPlayer plays WAV — so from then on it travels
    // the same road as an uploaded MP3: saveCustomSound probes it before keeping it.

    toggleRecording() {
        if (this._rec) this.stopRecording();
        else this.startRecording();
    }

    async startRecording() {
        if (this._rec) return;
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            this.toast('इस फ़ोन पर recording नहीं हो सकती', 'alert');
            return;
        }
        this.stopVoicePreview();
        const rec = { chunks: [], cancelled: false };
        // settles once the take is finished with, kept or not — Save waits on it
        rec.done = new Promise(res => { rec.settle = res; });
        this._rec = rec;
        // the buzz goes now, before the mic opens, so it isn't in the take
        this.vib();

        let stream;
        const askedAt = performance.now();
        try {
            // no echo cancellation: nothing plays while recording, and with it on
            // Android switches to call audio — a thinner voice, and playback that
            // can come out of the earpiece for a moment afterwards
            stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true },
            });
        } catch (e) {
            if (this._rec === rec) this._rec = null;
            this.renderRecording();
            rec.settle();
            if (!rec.cancelled) {
                const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
                // Turned down in a prompt that took a moment: Android asks again on
                // the next tap. Turned down instantly, with no prompt shown: Android
                // has stopped asking (denied twice), so Settings is the only way
                // left — open App info for them rather than a toast to tap past.
                const blocked = denied && performance.now() - askedAt < 500;
                if (blocked && this.isNative && this.OverlayReminder?.openAppSettings) {
                    this.toast('Permissions → Microphone → Allow करें', 'alert');
                    this.OverlayReminder.openAppSettings().catch(() => { });
                } else {
                    this.toast(denied ? 'Mic की permission चाहिए — Record दबाकर Allow करें' : 'Mic नहीं खुल पाया', 'alert');
                }
            }
            return;
        }
        // stopped or the sheet closed while the permission prompt was up
        if (this._rec !== rec) {
            stream.getTracks().forEach(t => t.stop());
            return;
        }

        rec.stream = stream;
        try {
            rec.mr = new MediaRecorder(stream);
        } catch {
            stream.getTracks().forEach(t => t.stop());
            this._rec = null;
            rec.settle();
            this.toast('इस फ़ोन पर recording नहीं हो सकती', 'alert');
            return;
        }
        rec.mr.ondataavailable = e => { if (e.data?.size) rec.chunks.push(e.data); };
        rec.mr.onstop = () => this.finishRecording(rec);

        // leaving the app throws the take away, rather than recording on unseen
        rec.onHide = () => { if (document.hidden) this.cancelRecording(); };
        document.addEventListener('visibilitychange', rec.onHide);

        try {
            rec.mr.start();
        } catch {
            this.cancelRecording();
            this.toast('Recording शुरू नहीं हो पाई — फिर try करें', 'alert');
            return;
        }
        rec.t0 = performance.now();
        rec.timer = setTimeout(() => this.stopRecording(), REC_MAX_MS);
        this.renderRecording();
        this.tickRecording(rec);
    }

    /** While recording: the time counts up. */
    tickRecording(rec) {
        if (this._rec !== rec || !rec.mr) return;
        const s = Math.floor((performance.now() - rec.t0) / 1000);
        document.getElementById('recTime').textContent = `0:${String(s).padStart(2, '0')}`;
        rec.tick = setTimeout(() => this.tickRecording(rec), 250);
    }

    stopRecording() {
        const rec = this._rec;
        if (!rec) return;
        this._rec = null;
        clearTimeout(rec.timer);
        clearTimeout(rec.tick);
        if (rec.onHide) document.removeEventListener('visibilitychange', rec.onHide);
        rec.held = performance.now() - (rec.t0 || performance.now());
        const recording = rec.mr && rec.mr.state !== 'inactive';
        if (recording) {
            try { rec.mr.stop(); }                    // onstop → finishRecording
            catch { rec.settle(); }
        } else {
            rec.settle();                             // still at the permission prompt
        }
        rec.stream?.getTracks().forEach(t => t.stop());
        this.renderRecording();
        if (recording && !rec.cancelled) this.vib();
    }

    cancelRecording() {
        if (!this._rec) return;
        this._rec.cancelled = true;
        this.stopRecording();
    }

    async finishRecording(rec) {
        try {
            if (rec.cancelled) return;
            if (rec.held < 600 || !rec.chunks.length) {
                this.toast('Record दबाएँ, नाम बोलें, फिर रोकें', 'alert');
                return;
            }
            let wav;
            try {
                wav = await this.recordingToWav(new Blob(rec.chunks, { type: rec.mr.mimeType || 'audio/webm' }));
            } catch (e) {
                console.log('Recording decode failed', e);
                this.toast('Recording नहीं बन पाई — फिर try करें', 'alert');
                return;
            }
            if (!wav) { this.toast('कुछ सुनाई नहीं दिया — थोड़ा पास से बोलें', 'alert'); return; }
            const b64 = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(wav);
            }).catch(() => null);
            // closed, or another sound chosen, while it was being made
            const open = document.getElementById('customNaamModal')?.classList.contains('show');
            if (!b64 || rec.cancelled || !open || this._rec || this._voice || this._voicePick !== 'mine') return;
            this._voice = { b64, source: 'rec', naam: null, voice: 'mine' };
            this.renderVoice();
            // heard back at once — unless Save stopped it, and is about to close the sheet
            if (!rec.saving) this.toggleVoicePreview();
        } finally {
            rec.settle();
        }
    }

    /**
     * The take → a mono 16-bit WAV at REC_RATE: silence trimmed from both ends
     * (a little air left so the first syllable isn't clipped), the peak brought
     * up to a steady level so a soft voice still carries in a reminder, and short
     * fades so it starts and ends without a click. null when nothing was said.
     */
    async recordingToWav(blob) {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = new AC();
        let take;
        try {
            take = await ctx.decodeAudioData(await blob.arrayBuffer());
        } finally {
            ctx.close?.().catch(() => {});
        }
        const frames = Math.ceil(take.duration * REC_RATE);
        if (!frames) return null;
        const off = new OfflineAudioContext(1, frames, REC_RATE);   // mixes down to mono
        const src = off.createBufferSource();
        src.buffer = take;
        src.connect(off.destination);
        src.start();
        const data = (await off.startRendering()).getChannelData(0);

        // loudness in 10 ms windows
        const win = Math.round(REC_RATE * 0.01);
        const n = Math.floor(data.length / win);
        const rms = new Float32Array(n);
        let loudest = 0;
        for (let w = 0; w < n; w++) {
            let sum = 0;
            for (let i = w * win; i < (w + 1) * win; i++) sum += data[i] * data[i];
            rms[w] = Math.sqrt(sum / win);
            if (rms[w] > loudest) loudest = rms[w];
        }
        if (loudest < 0.01) return null;
        const floor = Math.max(0.006, loudest * 0.12);
        // the voice starts where sound holds for a while — at least 6 of the next
        // 8 windows (~80 ms). A tap on the screen or a bump of the phone is a
        // click of 10–20 ms, so one at either end is passed over, not kept.
        const held = w => {
            let on = 0;
            for (let k = w; k < w + 8 && k < n; k++) if (rms[k] >= floor) on++;
            return on >= 6;
        };
        let first = 0;
        while (first < n && !(rms[first] >= floor && held(first))) first++;
        if (first >= n) return null;   // only clicks, no voice
        let last = n - 1;
        while (last > first && !(rms[last] >= floor && held(Math.max(first, last - 7)))) last--;
        const start = Math.max(0, first * win - Math.round(REC_RATE * 0.08));
        const end = Math.min(data.length, (last + 1) * win + Math.round(REC_RATE * 0.2));
        const clip = data.slice(start, end);

        let peak = 0;
        for (let i = 0; i < clip.length; i++) peak = Math.max(peak, Math.abs(clip[i]));
        const gain = Math.min(6, 0.9 / (peak || 1));
        const fade = Math.min(Math.round(REC_RATE * 0.015), clip.length >> 1);

        const out = new DataView(new ArrayBuffer(44 + clip.length * 2));
        const text = (at, s) => { for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i)); };
        text(0, 'RIFF'); out.setUint32(4, 36 + clip.length * 2, true); text(8, 'WAVE');
        text(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
        out.setUint32(24, REC_RATE, true); out.setUint32(28, REC_RATE * 2, true);
        out.setUint16(32, 2, true); out.setUint16(34, 16, true);
        text(36, 'data'); out.setUint32(40, clip.length * 2, true);
        for (let i = 0; i < clip.length; i++) {
            let g = gain;
            if (i < fade) g *= i / fade;
            else if (i >= clip.length - fade) g *= (clip.length - 1 - i) / fade;
            const v = Math.max(-1, Math.min(1, clip[i] * g));
            out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
        }
        return new Blob([out.buffer], { type: 'audio/wav' });
    }

    /** Record ⇄ "Tap to stop" with the time, while recording. */
    renderRecording() {
        const row = document.getElementById('voiceMakeRow');
        const btn = document.getElementById('recordBtn');
        if (!row || !btn) return;
        const on = !!this._rec?.mr;
        if (on) document.getElementById('recTime').textContent = '0:00';
        row.classList.toggle('recording', on);
        btn.setAttribute('aria-label', on ? 'Stop recording' : 'Record in your own voice');
    }

    toggleVoicePreview() {
        if (this._voiceAudio) { this.stopVoicePreview(); return; }
        if (!this._voice) return;
        const audio = new Audio(this._voice.b64);
        const wave = document.getElementById('voiceWave');
        const btn = document.getElementById('voicePlayBtn');
        this._voiceAudio = audio;
        btn.classList.add('playing');
        btn.querySelector('use').setAttribute('href', '#i-stop-fill');
        const tick = () => {
            if (this._voiceAudio !== audio) return;
            if (audio.duration) wave.style.setProperty('--p', Math.min(1, audio.currentTime / audio.duration));
            requestAnimationFrame(tick);
        };
        audio.addEventListener('ended', () => {
            wave.style.setProperty('--p', 1);
            this.stopVoicePreview(true);
        });
        audio.play().then(tick).catch(() => this.stopVoicePreview());
    }

    /** keepFill: leave the waveform full after it played to the end */
    stopVoicePreview(keepFill = false) {
        const audio = this._voiceAudio;
        this._voiceAudio = null;
        if (audio) { audio.pause(); audio.src = ''; }
        const btn = document.getElementById('voicePlayBtn');
        btn?.classList.remove('playing');
        btn?.querySelector('use')?.setAttribute('href', '#i-play-fill');
        if (!keepFill) document.getElementById('voiceWave')?.style.setProperty('--p', 0);
    }

    async saveCustomNaam() {
        const input = document.getElementById('customNaamInput');
        const naam = input.value.trim();

        if (!naam) {
            this.toast('कृपया नाम लिखें', 'alert');
            return;
        }

        // Check if naam conflicts with preset naams
        const presetNaams = ['राम', 'कृष्ण', 'राधा', 'शिव', 'सांब सदाशिव', 'वाहेगुरु', 'राधा वल्लभ श्री हरिवंश'];
        if (presetNaams.includes(naam)) {
            this.toast('यह नाम पहले से है', 'alert');
            return;
        }

        if (this._savingNaam) return;   // a second tap while the first is still saving
        this._savingNaam = true;
        try {
            // Save tapped mid-recording: that take is what they mean to keep — stop
            // it, let it be trimmed, and save it, rather than dropping it silently
            const rec = this._rec;
            if (rec) {
                rec.saving = true;
                this.stopRecording();
                await rec.done;
                if (!document.getElementById('customNaamModal')?.classList.contains('show')) return;
            }
            await this.commitCustomNaam(naam);
        } finally {
            this._savingNaam = false;
        }
    }

    async commitCustomNaam(naam) {
        // the sheet's draft: a made voice, a recording, an uploaded MP3, the saved one, or none
        this.stopVoicePreview();
        const soundBase64 = this._voice?.b64 || null;
        const soundSource = soundBase64 ? this._voice.source : null;
        const soundVoice = soundSource === 'ai' ? this._voice.voice : null;

        // stored first: if the phone's storage is full, say so and change nothing
        const draft = { naam, soundBase64, soundSource, soundVoice };
        try {
            localStorage.setItem('naamjaap_custom', JSON.stringify(draft));
        } catch (e) {
            console.log('Custom naam not stored', e);
            this.toast('आवाज़ save नहीं हो पाई — phone की storage भरी है', 'alert');
            return;
        }

        // If custom naam text changed, clean up old entry
        const oldNaam = this.customNaam?.naam;
        if (oldNaam && oldNaam !== naam) {
            // Delete orphaned audio entry for old naam
            delete this.naamAudio[oldNaam];

            // If old custom naam was currently selected, switch to new naam
            if (this.settings.naam === oldNaam) {
                this.settings.naam = naam;
                this.currentNaam.textContent = naam;
                this.popupNaam.textContent = naam;
                this.fitNaamSize();
                this.save();
                this.updateNative();
            }
        }

        // Save custom naam (already in storage, above)
        this.customNaam = draft;

        // Save custom sound to native internal storage for overlay playback
        let soundOk = !!soundBase64;
        if (this.isNative && this.OverlayReminder) {
            if (soundBase64) {
                try {
                    const result = await this.OverlayReminder.saveCustomSound({ soundBase64 });
                    if (result.success) {
                        console.log('Custom sound saved to native storage:', result.path, result.size, 'bytes');
                    } else {
                        // Say so now. The only other symptom is reminders that are
                        // silently mute forever, with nothing pointing at the cause.
                        soundOk = false;
                        this.toast(result.error || 'आवाज़ save नहीं हो पाई', 'alert');
                    }
                } catch (e) {
                    console.error('Error saving custom sound to native:', e);
                    soundOk = false;
                    this.toast('आवाज़ save नहीं हो पाई', 'alert');
                }
            }
            if (!soundOk) {
                // No usable sound — clear any stale file so it can't play the old one
                try {
                    await this.OverlayReminder.deleteCustomSound();
                } catch (e) { }
            }
        }

        // Don't hold on to a sound that won't play
        if (!soundOk && this.customNaam) {
            this.customNaam.soundBase64 = null;
            localStorage.setItem('naamjaap_custom', JSON.stringify(this.customNaam));
            delete this.naamAudio[naam];
        }

        // Create audio object if sound exists (for web preview)
        if (soundOk) {
            const audio = new Audio(soundBase64);
            audio.preload = 'auto';
            audio.volume = 1.0;
            this.naamAudio[naam] = audio;
        }

        // Add/update button in grid
        this.renderCustomNaamButton();

        // written during the first-run tour: that's the naam they want — pick it
        if (this._tour) {
            const mine = this.naamGrid.querySelector('.naam-btn.custom');
            if (mine) this.selectNaam(mine);
            this._tourPlace?.();
        }

        this.hideCustomNaamModal();
        this.toast('नाम save हो गया', 'check');
        this.vib();
    }

    async deleteCustomNaam() {
        if (!this.customNaam) return;

        const deletedNaam = this.customNaam.naam;

        // If currently selected, switch to default
        if (this.settings.naam === deletedNaam) {
            this.settings.naam = 'राम';
            this.currentNaam.textContent = 'राम';
            this.popupNaam.textContent = 'राम';
            this.fitNaamSize();
            this.save();
            this.updateNative();
        }

        // Remove audio
        delete this.naamAudio[deletedNaam];

        // Delete custom sound from native storage
        if (this.isNative && this.OverlayReminder) {
            try {
                await this.OverlayReminder.deleteCustomSound();
            } catch (e) {
                console.log('Error deleting native custom sound:', e);
            }
        }

        // Remove button from grids
        const existingBtn = this.naamGrid.querySelector('.naam-btn.custom');
        if (existingBtn) existingBtn.remove();
        this.naamGrid.classList.remove('has-custom');
        const existingCounterBtn = document.getElementById('counterDropdown')?.querySelector('.dd-item.custom');
        if (existingCounterBtn) existingCounterBtn.remove();

        // Clear storage
        this.customNaam = null;
        localStorage.removeItem('naamjaap_custom');

        // Re-highlight correct naam
        this.naamGrid.querySelectorAll('.naam-btn').forEach(b => b.classList.toggle('active', b.dataset.naam === this.settings.naam));
        this._tourPlace?.();

        this.hideCustomNaamModal();
        this.toast('नाम हटा दिया', 'trash');
        this.vib();
    }

    loadCustomNaam() {
        try {
            const saved = localStorage.getItem('naamjaap_custom');
            if (saved) {
                this.customNaam = JSON.parse(saved);
                // Create audio if sound exists
                if (this.customNaam.soundBase64) {
                    const audio = new Audio(this.customNaam.soundBase64);
                    audio.preload = 'auto';
                    audio.volume = 1.0;
                    this.naamAudio[this.customNaam.naam] = audio;

                    // Re-sync to native storage (in case file was lost during update).
                    // The whole MP3 crosses the bridge as text — done once Home is up,
                    // not in the middle of the opening, where it made the mala stutter.
                    if (this.isNative && this.OverlayReminder) {
                        const b64 = this.customNaam.soundBase64;
                        (window.splashDone || Promise.resolve()).then(() => setTimeout(() => {
                            if (this.customNaam?.soundBase64 !== b64) return;   // changed or removed since
                            this.OverlayReminder.saveCustomSound({ soundBase64: b64 })
                                .then(r => { if (r.success) console.log('Custom sound re-synced to native'); })
                                .catch(() => {});
                        }, 1500));
                    }
                }
                // Render button
                this.renderCustomNaamButton();
            }
        } catch (e) { console.log('Failed to load custom naam', e); }
    }

    renderCustomNaamButton() {
        if (!this.customNaam) return;

        // Remove existing custom buttons if any
        const existingBtn = this.naamGrid.querySelector('.naam-btn.custom');
        if (existingBtn) existingBtn.remove();

        // Create home grid button
        const btn = document.createElement('button');
        btn.className = 'naam-btn custom';
        btn.dataset.naam = this.customNaam.naam;
        btn.textContent = this.customNaam.naam;

        if (this.settings.naam === this.customNaam.naam) {
            this.naamGrid.querySelectorAll('.naam-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
        }

        btn.addEventListener('click', () => this.selectNaam(btn));
        // theirs goes just before the + tile, which stays last
        this.naamGrid.insertBefore(btn, document.getElementById('addCustomNaamBtn'));
        this.naamGrid.classList.add('has-custom');

        // Also add to counter dropdown
        const counterDropdown = document.getElementById('counterDropdown');
        if (counterDropdown) {
            const existingCounterBtn = counterDropdown.querySelector('.dd-item.custom');
            if (existingCounterBtn) existingCounterBtn.remove();

            const cBtn = document.createElement('button');
            cBtn.className = 'dd-item custom';
            cBtn.dataset.naam = this.customNaam.naam;
            cBtn.textContent = this.customNaam.naam;

            if (this.settings.naam === this.customNaam.naam) {
                counterDropdown.querySelectorAll('.dd-item').forEach(b => b.classList.remove('active'));
                cBtn.classList.add('active');
            }

            cBtn.addEventListener('click', () => this.selectCounterNaam(cBtn));
            counterDropdown.appendChild(cBtn);
        }
        this.fitHomeHero();   // the grid may have gained a row
    }
}

/* ============================================================
   POPUP STAGE — the three boxless reminder styles.
   No card, no pill: the naam floats in Rozha One over a soft fade that
   dissolves into the screen, so it reads on any app without drawing an edge.
   OverlayService.NaamStageView draws the same thing natively — keep the
   numbers in step. All sizes are CSS px, which map 1:1 to Android dp.
   ============================================================ */
const clamp01 = v => Math.max(0, Math.min(1, v));
const easeOut = v => 1 - Math.pow(1 - clamp01(v), 3);
const easeInOut = v => (v = clamp01(v)) < .5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;

/** How Aurora's edge light falls away from the bezel: steep, then a long faint reach. */
const FALLOFF = [[0, 1], [.04, .9], [.15, .5], [.38, .2], [.7, .06], [1, 0]];

/** Aurora's palette: warm to cool, like light through a prism. */
const AURORA = [[255, 138, 61], [255, 77, 141], [139, 92, 246], [59, 130, 246], [34, 211, 238]];

/**
 * One column of a time wheel: its rows on a drum. Drag it (finger or mouse),
 * flick it, turn it with a mouse wheel or the arrow keys, or tap a row — it
 * coasts, slows and lands exactly on a row, the way a phone's alarm clock does.
 * Rows foreshorten and fade as the drum turns them away; a looping column has
 * no ends. Draws only while it moves.
 */
class WheelColumn {
    constructor(el, labels, { loop = false, onIndex } = {}) {
        this.el = el;
        this.labels = labels;
        this.n = labels.length;
        this.loop = loop;
        this.onIndex = onIndex;
        this.row = 40;                          // px between rows at the middle
        this.step = 20 * Math.PI / 180;         // the drum's turn per row
        this.radius = this.row / Math.sin(this.step);
        this.pos = 0;                           // which row (fractional) sits in the middle
        this.vel = 0;                           // rows a second
        this.target = 0;
        this.index = 0;
        this.raf = null;
        this.last = 0;

        el.textContent = '';
        this.items = Array.from({ length: 9 }, () => {
            const item = document.createElement('div');
            item.className = 'wheel-item';
            el.appendChild(item);
            return item;
        });
        this.bind();
        this.render();
    }

    wrap(k) { return ((k % this.n) + this.n) % this.n; }

    /** The row at fractional position k, or -1 past a non-looping column's ends. */
    rowAt(k) {
        if (this.loop) return this.wrap(k);
        return k >= 0 && k < this.n ? k : -1;
    }

    render() {
        const base = Math.floor(this.pos);
        const middle = Math.round(this.pos);
        this.items.forEach((item, j) => {
            const k = base - 4 + j;
            const a = (k - this.pos) * this.step;
            const i = this.rowAt(k);
            if (i < 0 || Math.abs(a) >= Math.PI / 2) {
                item.style.visibility = 'hidden';
                return;
            }
            item.style.visibility = '';
            if (item._label !== this.labels[i]) item.textContent = item._label = this.labels[i];
            const c = Math.cos(a);
            item.style.transform = `translateY(${(this.radius * Math.sin(a)).toFixed(2)}px) scaleY(${c.toFixed(3)})`;
            // gone by the time a row turns 60° away, so nothing peeks in at the edges
            item.style.opacity = Math.pow(Math.max(0, (c - 0.5) / 0.5), 1.2).toFixed(3);
            item.classList.toggle('on', k === middle);
        });
        const index = this.rowAt(middle);
        if (index >= 0 && index !== this.index) {
            this.index = index;
            this.el.setAttribute('aria-valuetext', this.labels[index]);
            this.onIndex?.(index);
        }
    }

    /** Coast to row k: a critically damped spring from wherever it is, at whatever speed. */
    land(k) {
        this.target = this.loop ? k : Math.max(0, Math.min(this.n - 1, k));
        if (this.raf === null) {
            this.last = performance.now();
            this.raf = requestAnimationFrame(t => this.frame(t));
        }
    }

    frame(now) {
        const dt = Math.min(0.032, (now - this.last) / 1000);
        this.last = now;
        const k = 170, c = 2 * Math.sqrt(k);
        this.vel += (k * (this.target - this.pos) - c * this.vel) * dt;
        this.pos += this.vel * dt;
        const done = Math.abs(this.target - this.pos) < 0.002 && Math.abs(this.vel) < 0.02;
        if (done) { this.pos = this.target; this.vel = 0; }
        this.render();
        this.raf = done ? null : requestAnimationFrame(t => this.frame(t));
    }

    stop() {
        if (this.raf !== null) cancelAnimationFrame(this.raf);
        this.raf = null;
    }

    /** Straight to row i: no coasting, no callback. */
    set(i) {
        this.stop();
        this.pos = this.target = i;
        this.vel = 0;
        this.index = i;
        this.el.setAttribute('aria-valuetext', this.labels[i]);
        this.render();
    }

    bind() {
        const el = this.el;
        let drag = null;

        el.addEventListener('pointerdown', e => {
            if (e.button > 0) return;
            this.stop();
            this.vel = 0;
            // keep the drag even when the finger strays off the column
            try { el.setPointerCapture(e.pointerId); } catch (err) { }
            drag = { y: e.clientY, pos: this.pos, t: performance.now(), moved: 0, samples: [[performance.now(), this.pos]] };
        });

        el.addEventListener('pointermove', e => {
            if (!drag) return;
            const dy = e.clientY - drag.y;
            drag.moved = Math.max(drag.moved, Math.abs(dy));
            let pos = drag.pos - dy / this.row;
            // past a non-looping column's ends it gives, but less and less
            if (!this.loop) {
                if (pos < 0) pos = -this.rubber(-pos);
                else if (pos > this.n - 1) pos = this.n - 1 + this.rubber(pos - (this.n - 1));
            }
            this.pos = pos;
            const now = performance.now();
            drag.samples.push([now, pos]);
            while (drag.samples.length > 2 && now - drag.samples[0][0] > 90) drag.samples.shift();
            this.render();
        });

        const end = e => {
            if (!drag) return;
            const d = drag;
            drag = null;
            if (d.moved < 6 && performance.now() - d.t < 350) {
                // a tap: the row under the finger comes to the middle
                const r = el.getBoundingClientRect();
                const off = (e.clientY - (r.top + r.height / 2)) / this.radius;
                const a = Math.asin(Math.max(-0.99, Math.min(0.99, off)));
                this.land(Math.round(this.pos + a / this.step));
                return;
            }
            // a flick carries on: land where its speed would take it
            const [t0, p0] = d.samples[0];
            const [t1, p1] = d.samples[d.samples.length - 1];
            this.vel = t1 > t0 ? (p1 - p0) / ((t1 - t0) / 1000) : 0;
            // twelve rows round: even a hard flick coasts at most about eight
            this.vel = Math.max(-30, Math.min(30, this.vel));
            this.land(Math.round(this.pos + this.vel * 0.28));
        };
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);

        // a mouse wheel turns a row a notch; a trackpad glides, then settles
        let settle = 0;
        el.addEventListener('wheel', e => {
            e.preventDefault();
            const notch = e.deltaMode === 1 || Math.abs(e.deltaY) >= 40;
            if (notch) {
                this.land((this.raf !== null ? this.target : Math.round(this.pos)) + Math.sign(e.deltaY));
                return;
            }
            this.stop();
            this.vel = 0;
            this.pos += e.deltaY / this.row;
            if (!this.loop) this.pos = Math.max(-0.4, Math.min(this.n - 0.6, this.pos));
            this.render();
            clearTimeout(settle);
            settle = setTimeout(() => this.land(Math.round(this.pos)), 90);
        }, { passive: false });

        el.addEventListener('keydown', e => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            this.land((this.raf !== null ? this.target : Math.round(this.pos)) + (e.key === 'ArrowDown' ? 1 : -1));
        });
    }

    rubber(x) { return x * 0.32 / (1 + x * 0.5); }
}

/**
 * A time wheel, like a phone's own alarm clock: hour and minute (in fives) on
 * looping drums, AM/PM beside them. Each row that reaches the middle ticks.
 * onChange gets minutes after midnight as the picked time changes.
 */
class TimeWheel {
    constructor(root, { onChange, onTick } = {}) {
        this.silent = false;
        this._tickAt = 0;
        const changed = () => {
            if (this.silent) return;
            onChange?.(this.value);
            // a tick per row, but never a buzz on a fast flick
            const now = performance.now();
            if (now - this._tickAt > 45) {
                this._tickAt = now;
                onTick?.();
            }
        };
        const part = p => root.querySelector(`[data-part="${p}"]`);
        const hours = Array.from({ length: 12 }, (_, i) => String(i + 1));
        const minutes = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));
        this.h = new WheelColumn(part('h'), hours, { loop: true, onIndex: changed });
        this.m = new WheelColumn(part('m'), minutes, { loop: true, onIndex: changed });
        this.p = new WheelColumn(part('p'), ['AM', 'PM'], { onIndex: changed });
    }

    /** Minutes after midnight → the wheel, at once: no ticks, no onChange. */
    set(minutes) {
        const m = (Math.round(minutes / 5) * 5) % 1440;
        const h24 = Math.floor(m / 60);
        this.silent = true;
        this.h.set((h24 % 12 || 12) - 1);
        this.m.set((m % 60) / 5);
        this.p.set(h24 >= 12 ? 1 : 0);
        this.silent = false;
    }

    get value() {
        const h = (this.h.index + 1) % 12 + (this.p.index === 1 ? 12 : 0);
        return h * 60 + this.m.index * 5;
    }
}

class PopupStage {
    constructor(canvas) {
        this.cv = canvas;
        this.ctx = canvas.getContext('2d');
        // Veil writes the naam on through a mask; the mask needs its own layer
        this.off = document.createElement('canvas');
        this.octx = this.off.getContext('2d');
        this.raf = null;
    }

    static safeTop() {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top,0px);visibility:hidden';
        document.body.appendChild(probe);
        const h = probe.getBoundingClientRect().height || 0;
        probe.remove();
        return h;
    }

    show(mode, naam) {
        this.mode = mode;
        this.naam = naam;
        this.safe = PopupStage.safeTop();
        this.W = window.innerWidth;
        this.H = this.safe + 230;

        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        for (const c of [this.cv, this.off]) {
            c.width = Math.round(this.W * dpr);
            c.height = Math.round(this.H * dpr);
        }
        this.cv.style.height = this.H + 'px';
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.octx.setTransform(dpr, 0, 0, dpr, 0, 0);

        this.layout();
        // the first preview can beat the font in — re-measure once it lands
        if (document.fonts && !document.fonts.check(this.font, this.naam)) {
            document.fonts.load(this.font, this.naam)
                .then(() => { if (this.mode === mode && this.naam === naam) this.layout(); })
                .catch(() => { });
        }
        // Ember's light: 8 soft bokeh behind, 14 sparks in front, already mid-flight
        this.motes = mode === 'ember'
            ? [...Array.from({ length: 8 }, () => this.newMote('bokeh', -Math.random() * 5000)),
               ...Array.from({ length: 14 }, () => this.newMote('spark', -Math.random() * 2500))]
            : null;

        clearTimeout(this._stopT);
        this.cv.classList.remove('out');
        this.cv.classList.add('show');
        cancelAnimationFrame(this.raf);
        this.t0 = performance.now();
        const tick = now => {
            this.draw(now - this.t0);
            this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
    }

    hide() {
        if (!this.cv.classList.contains('show')) return;
        this.cv.classList.remove('show');
        this.cv.classList.add('out');           // CSS fades and lifts it away
        clearTimeout(this._stopT);
        this._stopT = setTimeout(() => {
            cancelAnimationFrame(this.raf);
            this.raf = null;
            this.cv.classList.remove('out');
            this.ctx.clearRect(0, 0, this.W, this.H);
        }, 420);
    }

    /** Fit the naam to the width, then centre its ink (not its line box) on cy. */
    layout() {
        const ctx = this.ctx;
        let size = this.mode === 'aurora' ? 46 : 48;
        const font = s => `${s}px 'Rozha One', serif`;
        ctx.font = font(size);
        const maxW = this.W - 56;
        const w0 = ctx.measureText(this.naam).width;
        if (w0 > maxW) size *= maxW / w0;
        ctx.font = this.font = font(size);
        const m = ctx.measureText(this.naam);
        this.tw = m.width;
        this.th = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
        this.cx = this.W / 2;
        this.cy = this.safe + 84;
        this.base = this.cy + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    }

    draw(t) {
        this.ctx.clearRect(0, 0, this.W, this.H);
        if (this.mode === 'veil') this.drawVeil(t);
        else if (this.mode === 'ember') this.drawEmber(t);
        else this.drawAurora(t);
    }

    /** Fills a vertical fade that ends fully transparent, so there's never an edge. */
    fade(rgb, stops) {
        const g = this.ctx.createLinearGradient(0, 0, 0, this.H);
        stops.forEach(([at, a]) => g.addColorStop(at, `rgba(${rgb},${a})`));
        this.ctx.fillStyle = g;
        this.ctx.fillRect(0, 0, this.W, this.H);
    }

    /* ---- Veil: a dark fade drops from the top; a saffron brush writes the naam ---- */
    drawVeil(t) {
        const { ctx, cx, tw, W, H } = this;
        const a = easeOut(t / 450);
        this.fade('10,8,6', [[0, .92 * a], [.38, .82 * a], [.62, .48 * a], [.82, .16 * a], [1, 0]]);

        // written on left→right through a feathered mask, rising 5px as it lands
        const p = easeOut((t - 200) / 1150);
        const F = 34;
        const rx = cx - tw / 2 - F + (tw + 2 * F) * p;     // leading edge of the reveal
        const o = this.octx;
        o.clearRect(0, 0, W, H);
        o.font = this.font;
        o.textAlign = 'center';
        o.fillStyle = '#FBF5EA';
        o.fillText(this.naam, cx, this.base + 5 * (1 - p));
        o.globalCompositeOperation = 'destination-in';
        const mask = o.createLinearGradient(rx - F, 0, rx, 0);
        mask.addColorStop(0, '#000');
        mask.addColorStop(1, 'rgba(0,0,0,0)');
        o.fillStyle = mask;
        o.fillRect(0, 0, W, H);
        o.globalCompositeOperation = 'source-over';
        ctx.drawImage(this.off, 0, 0, W, H);

        // the brush: a saffron stroke riding the reveal edge, glowing as it goes
        if (p > 0 && p < 1) {
            const e = Math.sin(Math.PI * p);
            const bx = rx - F * .5;
            const glow = ctx.createRadialGradient(bx, this.cy, 0, bx, this.cy, 30);
            glow.addColorStop(0, `rgba(255,122,30,${.45 * e})`);
            glow.addColorStop(1, 'rgba(255,122,30,0)');
            ctx.fillStyle = glow;
            ctx.fillRect(bx - 30, this.cy - 30, 60, 60);
            ctx.fillStyle = `rgba(255,140,50,${.95 * e})`;
            ctx.fillRect(bx - 1, this.cy - this.th * .72, 2, this.th * 1.34);
        }

        // once written, a fine gold rule opens out beneath
        const q = easeOut((t - 1150) / 800);
        if (q > 0) {
            const hw = 44 * q;
            const y = this.cy + this.th / 2 + 16;
            const lg = ctx.createLinearGradient(cx - hw, 0, cx + hw, 0);
            lg.addColorStop(0, 'rgba(217,167,67,0)');
            lg.addColorStop(.5, 'rgba(236,196,110,.95)');
            lg.addColorStop(1, 'rgba(217,167,67,0)');
            ctx.fillStyle = lg;
            ctx.fillRect(cx - hw, y, hw * 2, 1);
        }
    }

    /** Radial glow squashed into an ellipse: rx wide, ry tall, edgeless. */
    ellipse(x, y, rx, ry, stops) {
        if (rx <= 0 || ry <= 0) return;
        const ctx = this.ctx;
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1, ry / rx);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        stops.forEach(([at, col]) => g.addColorStop(at, col));
        ctx.fillStyle = g;
        ctx.fillRect(-rx, -rx, 2 * rx, 2 * rx);
        ctx.restore();
    }

    /* ---- Ember: gilded naam, a cinematic flare, bokeh and sparks ---- */
    drawEmber(t) {
        const { ctx, cx, cy, tw, W } = this;
        const a = easeOut(t / 700);
        this.fade('12,7,3', [[0, .95 * a], [.3, .88 * a], [.5, .68 * a], [.65, .45 * a], [.78, .24 * a], [.9, .08 * a], [1, 0]]);

        // the flare: a long thin streak of light through the naam, opening out
        // from the centre like an anamorphic lens catching a flame
        const open = easeOut((t - 150) / 900);
        const breathe = .85 + .15 * Math.sin(t / 700);
        this.ellipse(cx, cy, W * .55 * (.4 + .6 * open), 46, [
            [0, `rgba(255,140,50,${.3 * a * breathe})`], [1, 'rgba(255,140,50,0)']]);
        this.ellipse(cx, cy + this.th * .08, W * .62 * open, 5, [
            [0, `rgba(255,214,150,${.6 * a * breathe})`],
            [.35, `rgba(255,150,60,${.35 * a * breathe})`],
            [1, 'rgba(255,120,40,0)']]);

        this.drawMotes(t, a, 'bokeh');        // out of focus, behind

        // gilded type: focus-pull in, lit from within
        const s = 1.08 - .08 * easeOut(t / 900);
        const top = cy - this.th / 2, bot = cy + this.th / 2;
        ctx.save();
        ctx.globalAlpha = a;
        ctx.translate(cx, cy);
        ctx.scale(s, s);
        ctx.translate(-cx, -cy);
        ctx.font = this.font;
        ctx.textAlign = 'center';
        const gold = ctx.createLinearGradient(0, top, 0, bot);
        gold.addColorStop(0, '#FFF4D6');
        gold.addColorStop(.42, '#F6CF7A');
        gold.addColorStop(.7, '#E0A64A');
        gold.addColorStop(1, '#B9772A');
        ctx.shadowColor = 'rgba(255,150,50,.5)';
        ctx.shadowBlur = 22;
        ctx.fillStyle = gold;
        ctx.fillText(this.naam, cx, this.base);
        ctx.shadowColor = 'transparent';

        // a gleam crosses the gold — first as it settles, then every few seconds
        const since = t - 900;
        const sp = since > 0 ? (since % 3600) / 1100 : -1;
        if (sp >= 0 && sp <= 1) {
            const sx = cx - tw / 2 - 60 + (tw + 120) * easeInOut(sp);
            const sh = ctx.createLinearGradient(sx - 40, top, sx + 40, bot);
            sh.addColorStop(0, 'rgba(255,255,255,0)');
            sh.addColorStop(.5, 'rgba(255,252,240,.85)');
            sh.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = sh;
            ctx.fillText(this.naam, cx, this.base);
        }
        ctx.restore();

        this.drawMotes(t, a, 'spark');        // sharp, in front
    }

    /** Bokeh: big soft discs, slow. Sparks: tiny hot points with short trails, quick. */
    newMote(kind, born) {
        const spread = Math.max(this.tw * 1.8, 220);
        return kind === 'bokeh'
            ? { kind, born, x: (Math.random() - .5) * spread, life: 4200 + Math.random() * 2400,
                speed: 6 + Math.random() * 8, r: 7 + Math.random() * 14, ph: Math.random() * 6.283,
                peak: .07 + Math.random() * .08 }
            : { kind, born, x: (Math.random() - .5) * spread * .8, life: 1600 + Math.random() * 1400,
                speed: 26 + Math.random() * 30, r: .6 + Math.random() * .9, ph: Math.random() * 6.283,
                peak: .75 + Math.random() * .25 };
    }

    drawMotes(t, a, kind) {
        const { ctx, cx, cy, th } = this;
        for (let i = 0; i < this.motes.length; i++) {
            let m = this.motes[i];
            if (m.kind !== kind) continue;
            let age = t - m.born;
            if (age > m.life) { m = this.motes[i] = this.newMote(kind, t); age = 0; }
            const env = Math.sin(Math.PI * age / m.life);
            const rise = m.speed * age / 1000;
            if (kind === 'bokeh') {
                const x = cx + m.x + Math.sin(age / 900 + m.ph) * 10;
                const y = cy + 24 - rise;
                const al = m.peak * env * a;
                const g = ctx.createRadialGradient(x, y, 0, x, y, m.r);
                g.addColorStop(0, `rgba(255,190,110,${al * .8})`);
                g.addColorStop(.75, `rgba(255,190,110,${al})`);
                g.addColorStop(1, 'rgba(255,190,110,0)');
                ctx.fillStyle = g;
                ctx.fillRect(x - m.r, y - m.r, 2 * m.r, 2 * m.r);
            } else {
                const x = cx + m.x + Math.sin(age / 400 + m.ph) * 5;
                const y = cy + th * .3 - rise;
                const al = m.peak * env * a * (.6 + .4 * Math.sin(age / 90 + m.ph));
                const tail = m.speed * .18;
                const g = ctx.createLinearGradient(x, y, x, y + tail);
                g.addColorStop(0, `rgba(255,226,170,${al})`);
                g.addColorStop(1, 'rgba(255,226,170,0)');
                ctx.strokeStyle = g;
                ctx.lineWidth = m.r * 1.4;
                ctx.lineCap = 'round';
                ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + tail); ctx.stroke();
                ctx.fillStyle = `rgba(255,240,205,${al})`;
                ctx.beginPath(); ctx.arc(x, y, m.r, 0, 6.283); ctx.fill();
            }
        }
    }

    /* ---- Aurora: light flowing along the top edge; the naam floats beneath ---- */
    drawAurora(t) {
        const { ctx, W, H, cx } = this;
        const a = easeOut(t / 800);
        const pour = easeOut(t / 1100);                 // the light pours down from the edge
        const s = t / 1000;
        this.fade('8,6,14', [[0, .92 * a], [.4, .82 * a], [.64, .48 * a], [.84, .15 * a], [1, 0]]);

        // One continuous band of colour hugging the edge — not blobs — falling off
        // the way light does: bright at the bezel, a long faint reach below.
        // Two flows cross in opposite directions so the hues keep mixing.
        const G = 170 * (.35 + .65 * pour) * (.92 + .08 * Math.sin(s * 1.3));
        const o = this.octx;
        o.clearRect(0, 0, W, H);
        o.fillStyle = this.flow(o, s * 70, W);
        o.fillRect(0, 0, W, G);
        o.globalCompositeOperation = 'screen';
        o.globalAlpha = .55;
        o.fillStyle = this.flow(o, -s * 45 + W * .37, W);
        o.fillRect(0, 0, W, G);
        o.globalAlpha = 1;
        o.globalCompositeOperation = 'destination-in';
        const fall = o.createLinearGradient(0, 0, 0, G);
        FALLOFF.forEach(([at, k]) => fall.addColorStop(at, `rgba(0,0,0,${k})`));
        o.fillStyle = fall;
        o.fillRect(0, 0, W, G);
        o.globalCompositeOperation = 'source-over';
        ctx.save();
        ctx.globalAlpha = a;
        ctx.globalCompositeOperation = 'screen';
        ctx.drawImage(this.off, 0, 0, W, H);
        // the bezel itself runs hot
        ctx.fillStyle = 'rgba(255,255,255,.35)';
        ctx.fillRect(0, 0, W, 1.5);
        ctx.restore();

        // the naam drifts down, a little of the light caught in it
        const ta = easeOut((t - 300) / 700);
        const top = this.cy - this.th / 2, bot = this.cy + this.th / 2;
        ctx.save();
        ctx.globalAlpha = ta;
        ctx.font = this.font;
        ctx.textAlign = 'center';
        const ink = ctx.createLinearGradient(0, top, 0, bot);
        ink.addColorStop(0, '#FFFFFF');
        ink.addColorStop(1, '#E9E4FF');
        ctx.shadowColor = 'rgba(150,110,255,.55)';
        ctx.shadowBlur = 24;
        ctx.fillStyle = ink;
        ctx.fillText(this.naam, cx, this.base - 8 * (1 - ta));
        ctx.restore();
    }

    /** The palette as a horizontal gradient, one cycle per screen width, slid by `shift`. */
    flow(c, shift, W) {
        const n = AURORA.length;
        const off = ((shift % W) + W) % W;
        const g = c.createLinearGradient(-off, 0, 2 * W - off, 0);
        for (let k = 0; k <= 2 * n; k++) {
            const [r, gg, b] = AURORA[k % n];
            g.addColorStop(k / (2 * n), `rgb(${r},${gg},${b})`);
        }
        return g;
    }
}
PopupStage.MODES = ['veil', 'ember', 'aurora'];

document.addEventListener('DOMContentLoaded', () => { window.app = new App(); window.app.init(); });
