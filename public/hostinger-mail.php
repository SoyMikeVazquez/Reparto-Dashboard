<?php
/**
 * Puente IMAP / SMTP directo para Hostinger Business Web Hosting.
 * Lee las credenciales desde hostinger-mail-config.php (mismo directorio).
 */
header("Content-Type: application/json; charset=UTF-8");
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Authorization");

if ($_SERVER["REQUEST_METHOD"] === "OPTIONS") {
    http_response_code(204);
    exit;
}

$configPath = __DIR__ . "/hostinger-mail-config.php";
if (!file_exists($configPath)) {
    http_response_code(503);
    echo json_encode([
        "ok" => false,
        "needsConfig" => true,
        "error" => "Falta el archivo hostinger-mail-config.php en el servidor de Hostinger."
    ]);
    exit;
}

$config = require $configPath;
$emailUser = $config["email"] ?? "admin@pideloseguro.com";
$emailPass = $config["password"] ?? "";
$imapHost  = $config["imap_host"] ?? "imap.hostinger.com";
$imapPort  = (int)($config["imap_port"] ?? 993);
$smtpHost  = $config["smtp_host"] ?? "smtp.hostinger.com";
$smtpPort  = (int)($config["smtp_port"] ?? 465);
$fromName  = $config["from_name"] ?? "Pídelo Seguro";

if (!$emailUser || !$emailPass) {
    http_response_code(500);
    echo json_encode(["ok" => false, "error" => "Credenciales incompletas en hostinger-mail-config.php."]);
    exit;
}

$action = $_GET["action"] ?? "";
if ($_SERVER["REQUEST_METHOD"] === "POST" && !$action) {
    $rawBody = file_get_contents("php://input");
    $jsonBody = json_decode($rawBody, true);
    $action = $jsonBody["action"] ?? "send";
}

function decodeMimeStr($str) {
    if (!$str) return "";
    $elements = imap_mime_header_decode($str);
    $out = "";
    foreach ($elements as $el) {
        $charset = ($el->charset && strtoupper($el->charset) !== "DEFAULT") ? $el->charset : "UTF-8";
        $text = $el->text;
        if (strtoupper($charset) !== "UTF-8" && function_exists("mb_convert_encoding")) {
            $text = @mb_convert_encoding($text, "UTF-8", $charset);
        }
        $out .= $text;
    }
    return $out;
}

function decodePartBody($body, $encoding) {
    switch ($encoding) {
        case 3: return base64_decode($body);
        case 4: return quoted_printable_decode($body);
        default: return $body;
    }
}

function extractEmailBody($imap, $msgNo) {
    $structure = @imap_fetchstructure($imap, $msgNo);
    if (!$structure) {
        return ["html" => "", "text" => @imap_body($imap, $msgNo)];
    }

    $html = "";
    $text = "";

    $walk = function ($part, $partNum) use ($imap, $msgNo, &$html, &$text, &$walk) {
        if (!empty($part->parts)) {
            foreach ($part->parts as $idx => $subPart) {
                $prefix = $partNum ? ($partNum . "." . ($idx + 1)) : (string)($idx + 1);
                $walk($subPart, $prefix);
            }
            return;
        }

        $subtype = strtoupper($part->subtype ?? "PLAIN");
        if ($part->type == 0) { // TEXT
            $raw = $partNum ? @imap_fetchbody($imap, $msgNo, $partNum) : @imap_body($imap, $msgNo);
            $decoded = decodePartBody($raw, $part->encoding ?? 0);

            $charset = "UTF-8";
            if (!empty($part->parameters)) {
                foreach ($part->parameters as $p) {
                    if (strtolower($p->attribute) === "charset") {
                        $charset = $p->value;
                    }
                }
            }
            if (strtoupper($charset) !== "UTF-8" && function_exists("mb_convert_encoding")) {
                $decoded = @mb_convert_encoding($decoded, "UTF-8", $charset);
            }

            if ($subtype === "HTML" && !$html) {
                $html = $decoded;
            } elseif ($subtype === "PLAIN" && !$text) {
                $text = $decoded;
            }
        }
    };

    $walk($structure, "");
    return ["html" => $html, "text" => $text];
}

function findSentFolder($conn, $baseMbox) {
    $folders = @imap_list($conn, $baseMbox, "*");
    if (is_array($folders)) {
        foreach ($folders as $fullName) {
            $short = str_replace($baseMbox, "", $fullName);
            if (stripos($short, "sent") !== false || stripos($short, "enviado") !== false) {
                return $short;
            }
        }
    }
    foreach (["INBOX.Sent", "Sent", "Sent Items", "Sent Messages"] as $candidate) {
        if (@imap_reopen($conn, $baseMbox . $candidate, 0, 1)) {
            return $candidate;
        }
    }
    return "Sent";
}

function openImapFolder($host, $port, $user, $pass, $folder, $readOnly = false) {
    $flags = $readOnly ? OP_READONLY : 0;
    $params = ["DISABLE_AUTHENTICATOR" => "GSSAPI"];
    $baseMbox = "{" . $host . ":" . $port . "/imap/ssl/novalidate-cert}";

    $conn = @imap_open($baseMbox . "INBOX", $user, $pass, $flags, 1, $params);
    if (!$conn) {
        return [false, imap_last_error()];
    }

    if ($folder !== "Sent") {
        return [$conn, "INBOX"];
    }

    $sentName = findSentFolder($conn, $baseMbox);
    if (@imap_reopen($conn, $baseMbox . $sentName, $flags, 1)) {
        return [$conn, $sentName];
    }
    return [$conn, "INBOX"];
}

function smtpSend($host, $port, $user, $pass, $fromName, $to, $subject, $htmlBody) {
    $ctx = stream_context_create([
        "ssl" => [
            "verify_peer" => false,
            "verify_peer_name" => false,
            "allow_self_signed" => true
        ]
    ]);

    $socket = @stream_socket_client("ssl://{$host}:{$port}", $errno, $errstr, 15, STREAM_CLIENT_CONNECT, $ctx);
    if (!$socket) {
        return [false, "No se pudo conectar a SMTP ({$errno}): {$errstr}"];
    }

    $readResp = function () use ($socket) {
        $data = "";
        while ($line = fgets($socket, 515)) {
            $data .= $line;
            if (substr($line, 3, 1) === " ") break;
        }
        return $data;
    };

    $cmd = function ($command, $expectedPrefix = "2") use ($socket, $readResp) {
        fwrite($socket, $command . "\r\n");
        $resp = $readResp();
        if (substr(trim($resp), 0, strlen($expectedPrefix)) !== $expectedPrefix) {
            return [false, trim($resp)];
        }
        return [true, trim($resp)];
    };

    $greeting = $readResp();
    if (substr(trim($greeting), 0, 3) !== "220") {
        fclose($socket);
        return [false, "SMTP greeting inesperado: " . $greeting];
    }

    $domain = $_SERVER["HTTP_HOST"] ?? "pideloseguro.com";
    foreach ([
        ["EHLO {$domain}", "250"],
        ["AUTH LOGIN", "334"],
        [base64_encode($user), "334"],
        [base64_encode($pass), "235"],
        ["MAIL FROM:<{$user}>", "250"],
        ["RCPT TO:<{$to}>", "250"],
        ["DATA", "354"]
    ] as [$c, $exp]) {
        [$ok, $msg] = $cmd($c, $exp);
        if (!$ok) {
            fclose($socket);
            return [false, "Error SMTP en '{$c}': {$msg}"];
        }
    }

    $encodedSubject = "=?UTF-8?B?" . base64_encode($subject) . "?=";
    $encodedFromName = "=?UTF-8?B?" . base64_encode($fromName) . "?=";
    $headers = [
        "From: {$encodedFromName} <{$user}>",
        "To: <{$to}>",
        "Subject: {$encodedSubject}",
        "MIME-Version: 1.0",
        "Content-Type: text/html; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "Date: " . date("r")
    ];

    $rawMessage = implode("\r\n", $headers) . "\r\n\r\n" . chunk_split(base64_encode($htmlBody));
    $payload = $rawMessage . "\r\n.";
    [$okData, $msgData] = $cmd($payload, "250");
    fwrite($socket, "QUIT\r\n");
    fclose($socket);

    if (!$okData) {
        return [false, "Error al enviar cuerpo SMTP: {$msgData}", ""];
    }
    return [true, "Correo enviado", $rawMessage];
}

// STATUS
if ($action === "status") {
    echo json_encode([
        "ok" => true,
        "email" => $emailUser,
        "imapAvailable" => function_exists("imap_open"),
        "opensslAvailable" => extension_loaded("openssl")
    ]);
    exit;
}

// LIST EMAILS
if ($action === "list") {
    if (!function_exists("imap_open")) {
        http_response_code(500);
        echo json_encode(["ok" => false, "error" => "La extensión PHP IMAP no está habilitada en este servidor."]);
        exit;
    }

    $folder = ($_GET["folder"] ?? "INBOX") === "Sent" ? "Sent" : "INBOX";
    $limit  = min(60, max(5, (int)($_GET["limit"] ?? 25)));

    [$imap, $usedFolder] = openImapFolder($imapHost, $imapPort, $emailUser, $emailPass, $folder, true);
    if (!$imap) {
        http_response_code(500);
        echo json_encode(["ok" => false, "error" => "No se pudo abrir IMAP: " . $usedFolder]);
        exit;
    }

    $total = imap_num_msg($imap);
    $emails = [];

    if ($total > 0) {
        $start = max(1, $total - $limit + 1);
        $overview = imap_fetch_overview($imap, "{$start}:{$total}", 0);
        if (is_array($overview)) {
            $overview = array_reverse($overview);
            foreach ($overview as $ov) {
                $emails[] = [
                    "uid" => (int)($ov->uid ?? 0),
                    "msgno" => (int)($ov->msgno ?? 0),
                    "subject" => decodeMimeStr($ov->subject ?? "(Sin asunto)"),
                    "from" => decodeMimeStr($ov->from ?? ""),
                    "to" => decodeMimeStr($ov->to ?? $emailUser),
                    "date" => $ov->date ?? "",
                    "seen" => !empty($ov->seen)
                ];
            }
        }
    }

    imap_close($imap);
    echo json_encode([
        "ok" => true,
        "email" => $emailUser,
        "folder" => $usedFolder,
        "total" => $total,
        "emails" => $emails
    ]);
    exit;
}

// READ SINGLE EMAIL
if ($action === "read") {
    $uid = (int)($_GET["uid"] ?? 0);
    $folder = ($_GET["folder"] ?? "INBOX") === "Sent" ? "Sent" : "INBOX";
    if (!$uid) {
        http_response_code(400);
        echo json_encode(["ok" => false, "error" => "Falta UID del correo."]);
        exit;
    }

    [$imap, $err] = openImapFolder($imapHost, $imapPort, $emailUser, $emailPass, $folder);
    if (!$imap) {
        http_response_code(500);
        echo json_encode(["ok" => false, "error" => "Error IMAP: " . $err]);
        exit;
    }

    $msgNo = imap_msgno($imap, $uid);
    if (!$msgNo) {
        imap_close($imap);
        http_response_code(404);
        echo json_encode(["ok" => false, "error" => "Correo no encontrado."]);
        exit;
    }

    $header = imap_headerinfo($imap, $msgNo);
    $bodyData = extractEmailBody($imap, $msgNo);
    @imap_setflag_full($imap, (string)$uid, "\\Seen", ST_UID);
    imap_close($imap);

    echo json_encode([
        "ok" => true,
        "uid" => $uid,
        "subject" => decodeMimeStr($header->subject ?? "(Sin asunto)"),
        "from" => decodeMimeStr($header->fromaddress ?? ""),
        "to" => decodeMimeStr($header->toaddress ?? $emailUser),
        "date" => $header->date ?? "",
        "html" => $bodyData["html"],
        "text" => $bodyData["text"]
    ]);
    exit;
}

// SEND CORPORATE EMAIL VIA SMTP
if ($action === "send" && $_SERVER["REQUEST_METHOD"] === "POST") {
    $raw = file_get_contents("php://input");
    $data = json_decode($raw, true);
    $to = trim($data["to"] ?? "");
    $subject = trim($data["subject"] ?? "");
    $body = trim($data["body"] ?? "");

    if (!$to || !$subject || !$body) {
        http_response_code(400);
        echo json_encode(["ok" => false, "error" => "Campos obligatorios: to, subject, body."]);
        exit;
    }

    $htmlBody = nl2br(htmlspecialchars($body, ENT_QUOTES, "UTF-8"));
    [$sentOk, $sentMsg, $rawMessage] = smtpSend($smtpHost, $smtpPort, $emailUser, $emailPass, $fromName, $to, $subject, $htmlBody);

    if (!$sentOk) {
        http_response_code(500);
        echo json_encode(["ok" => false, "error" => $sentMsg]);
        exit;
    }

    // Save a copy into Hostinger's Sent folder via IMAP
    if (function_exists("imap_open") && $rawMessage) {
        $baseMbox = "{" . $imapHost . ":" . $imapPort . "/imap/ssl/novalidate-cert}";
        $conn = @imap_open($baseMbox . "INBOX", $emailUser, $emailPass, 0, 1, ["DISABLE_AUTHENTICATOR" => "GSSAPI"]);
        if ($conn) {
            $sentFolder = findSentFolder($conn, $baseMbox);
            @imap_append($conn, $baseMbox . $sentFolder, $rawMessage, "\\Seen");
            imap_close($conn);
        }
    }

    echo json_encode(["ok" => true, "message" => "Correo enviado correctamente desde {$emailUser}."]);
    exit;
}

http_response_code(400);
echo json_encode(["ok" => false, "error" => "Acción no válida."]);
