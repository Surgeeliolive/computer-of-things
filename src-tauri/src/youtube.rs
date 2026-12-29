//! Tells YouTube which app shows its player. YouTube asks desktop apps to send
//! their own ID as the Referer: https://developers.google.com/youtube/terms/required-minimum-functionality
//! It names the app, not the learner. Only the request that opens the player is changed.
use tauri::webview::PlatformWebview;
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_22, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
        COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
    },
    WebResourceRequestedEventHandler,
};
use windows::core::{w, Interface, Result, HSTRING};

pub fn identify(webview: PlatformWebview, app_id: &str) -> Result<()> {
    let filter = w!("https://www.youtube.com/embed/*");
    let referer = HSTRING::from(format!("https://{app_id}"));
    let mut token = Default::default();
    // SAFETY: Tauri runs this on the window's own thread, where these calls belong.
    unsafe {
        let view = webview.controller().CoreWebView2()?;
        // Without this newer call, requests from frames would be missed.
        view.cast::<ICoreWebView2_22>()?
            .AddWebResourceRequestedFilterWithRequestSourceKinds(
                filter,
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            )?;
        view.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                // The app's own pages pass through here as well, so check the address.
                let Some(args) = args else { return Ok(()) };
                let request = args.Request()?;
                let mut uri = windows::core::PWSTR::null();
                request.Uri(&mut uri)?;
                if webview2_com::take_pwstr(uri).starts_with("https://www.youtube.com/embed/") {
                    request.Headers()?.SetHeader(w!("Referer"), &referer)?;
                }
                Ok(())
            })),
            &mut token,
        )
    }
}
