#!/bin/sh
# Seeds the SFTP test account. atmoz/sftp runs scripts from /etc/sftp.d at container start.
# The account is chrooted to /home/mfm, so these paths appear as /upload/... to clients.
mkdir -p /home/mfm/upload/docs
printf 'hello from sftp\n' > /home/mfm/upload/hello.txt
printf '# readme\n' > /home/mfm/upload/docs/readme.md
chown -R 1001:100 /home/mfm/upload
