# Regenerates the synthetic demo call recordings in backend/seed/demo-calls (Windows speech voices).
# 8 kHz 16-bit mono WAV: telephone quality, about 1 MB a minute.
# Run: powershell -File backend/scripts/make-demo-calls.ps1
Add-Type -AssemblyName System.Speech
$out = Join-Path $PSScriptRoot '..\seed\demo-calls'
New-Item -ItemType Directory -Force $out | Out-Null
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(8000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$Z = 'Microsoft Zira Desktop'; $D = 'Microsoft David Desktop'; $H = 'Microsoft Hazel Desktop'

$calls = [ordered]@{
  'priya-callback' = @(
    @($Z, 'Good morning, this is Priya calling from My Connect. Is this a good time to talk for two minutes?'),
    @($D, 'Yes, go ahead. What is it about?'),
    @($Z, 'You filled in our form about telecalling software. How many people make calls in your team today?'),
    @($D, 'Around twenty. But the price you quoted last time felt high for us.'),
    @($Z, 'I understand. For twenty users the annual plan comes to about eight hundred rupees per user a month, and call recording and reports are included at no extra cost.'),
    @($D, 'That is better than I expected. I need to check with my director first.'),
    @($Z, 'Of course. Shall I call you back on Friday at eleven in the morning, after you have spoken with your director?'),
    @($D, 'Friday at eleven is fine. Please email me the proposal before that.'),
    @($Z, 'I will email the proposal today. Thank you for your time, and have a good day.')
  )
  'divya-pushy' = @(
    @($H, 'Hello, you need our software. It will double your sales, guaranteed.'),
    @($D, 'Sorry, who is this?'),
    @($H, 'My Connect. Everybody is buying it this week. If you sign today I can give you fifty percent off, but only today.'),
    @($D, 'I have not even seen what it does. Can you send me some details?'),
    @($H, 'Details are not needed, it works for everyone. Just say yes and I will send the invoice.'),
    @($D, 'No, I am not interested in buying like this.'),
    @($H, 'You will regret it. Okay, bye.')
  )
  'karthik-support' = @(
    @($D, 'Thank you for calling My Connect support, this is Karthik. How can I help you today?'),
    @($Z, 'Our call reports have not been downloading since yesterday and my manager needs them this evening. This is very frustrating.'),
    @($D, 'I am sorry about the trouble. May I ask which report you are trying to download, and whether it is Excel or PDF?'),
    @($Z, 'The agent performance report, in Excel.'),
    @($D, 'Thank you. Yesterday we changed the date filter. If the custom range ends before it starts, the download button stays disabled. Could you check the dates on your screen?'),
    @($Z, 'Oh, I see. The first day was after the last day. Now it is downloading.'),
    @($D, 'Wonderful. I will also note this so we show a clearer message. Is there anything else I can help with?'),
    @($Z, 'No, that solves it. Thank you, Karthik.'),
    @($D, 'You are welcome. Have a good evening.')
  )
  'rohan-converted' = @(
    @($D, 'Hello, this is Rohan from My Connect, Bengaluru. I am calling about the demo you attended on Monday.'),
    @($H, 'Yes, hello Rohan. My team liked the demo.'),
    @($D, 'Glad to hear it. Last time you asked whether two branches could share the same central numbers. They can, and each branch only sees its own calls and leads.'),
    @($H, 'That was our main concern. What about training for the team?'),
    @($D, 'Training is included. We run a two hour online session for your callers in the first week.'),
    @($H, 'Then let us go ahead with fifteen users from next month.'),
    @($D, 'Excellent. I will send the order form and invoice to your email today, and our onboarding team will call you on Wednesday to schedule the training.'),
    @($H, 'Perfect. Thank you.'),
    @($D, 'Thank you for choosing My Connect. Have a great day.')
  )
  'deepa-dnd' = @(
    @($Z, 'Good afternoon, this is Deepa from My Connect, Coimbatore. Am I speaking with the office manager?'),
    @($D, 'Yes. Look, this is the third call this month. Please do not call this number again.'),
    @($Z, 'I am sorry for the trouble. I will remove your number from our calling list right now, and you will not receive further calls from us.'),
    @($D, 'Thank you. That is all I wanted.'),
    @($Z, 'Understood. Thank you for letting me know, and have a good day.')
  )
}

foreach ($name in $calls.Keys) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.Rate = 1
  $file = Join-Path $out "$name.wav"
  $s.SetOutputToWaveFile($file, $fmt)
  foreach ($line in $calls[$name]) { $s.SelectVoice($line[0]); $s.Speak($line[1]) }
  $s.Dispose()
  "{0}: {1:N0} KB" -f $name, ((Get-Item $file).Length / 1KB)
}
