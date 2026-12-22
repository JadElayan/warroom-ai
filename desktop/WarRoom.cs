// Windows Forms shell. Pairing, network, agents and file operations stay in the TypeScript listener.
using System;
using System.Drawing;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Web.Script.Serialization;

sealed class WarRoom : Form {
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly string home = AppDomain.CurrentDomain.BaseDirectory;
    readonly string settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "WarRoom", "desktop.json");
    readonly Color white = Color.FromArgb(246,246,248), dark = Color.FromArgb(13,14,17), panel = Color.FromArgb(32,34,40);
    readonly TextBox folder = new TextBox(), link = new TextBox(), thread = new TextBox();
    readonly ComboBox agent = new ComboBox();
    readonly CheckBox react=new CheckBox(), integration=new CheckBox(), steps = new CheckBox(), remember = new CheckBox(), watch = new CheckBox();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly Label status = new Label();
    readonly Button connect = new Button(), latest = new Button(), browse = new Button();
    Process worker;
    StreamWriter input;
    string stamp = "", room = "";
    bool running;

    T Add<T>(T item,string label,int x,int y,int w,int h) where T:Control {
        item.Text=label;
        item.SetBounds(x,y,w,h);
        item.ForeColor=white;
        item.BackColor=item is Label || item is CheckBox ? dark : panel;
        if(item is Button) { var b=(Button)(Control)item; b.FlatStyle=FlatStyle.Flat; b.FlatAppearance.BorderSize=0; b.Cursor=Cursors.Hand; }
        if(item is TextBox)((TextBox)(Control)item).BorderStyle=BorderStyle.FixedSingle;
        Controls.Add(item);
        return item;
    }
    void OpenWindow(){Show();WindowState=FormWindowState.Normal;Activate();}
    string Field(Dictionary<string,object> d,string name){
        object v;return d.TryGetValue(name,out v)?Convert.ToString(v):"";
    }
    void Review(Dictionary<string,object> data) {
        OpenWindow();
        using(var f = new Form()){
            f.Text="Review proposed edit  /  "+Field(data,"path");
            f.Size=new Size(1020,710);f.MinimumSize=new Size(720,500);f.StartPosition=FormStartPosition.CenterParent;
            f.BackColor=dark;f.ForeColor=white;f.Font=Font;
            var split=new SplitContainer { Dock=DockStyle.Fill,SplitterWidth=8,Size=new Size(990,500),SplitterDistance=490 };
            foreach(string key in new[]{"before","after"}){
                var parent=key=="before"?split.Panel1:split.Panel2;
                parent.Controls.Add(new TextBox { Multiline=true, ReadOnly=true, ScrollBars=ScrollBars.Both,
                    WordWrap=false,Dock=DockStyle.Fill,BackColor=panel,ForeColor=white,Font=new Font("Consolas",10),Text=Field(data,key).Replace("\r\n","\n").Replace("\n","\r\n") });
                parent.Controls.Add(new Label { Dock=DockStyle.Top,Height=36,Text=key=="before"?"Current file":"Proposed file" });
            }
            var bottom=new FlowLayoutPanel {Dock=DockStyle.Bottom,Height=54,FlowDirection=FlowDirection.RightToLeft};
            var cancel=new Button {Text="Decline",Size=new Size(130,40),DialogResult=DialogResult.Cancel,BackColor=panel};
            bottom.Controls.Add(cancel);
            bottom.Controls.Add(new Button {Text="Apply to file",Size=new Size(160,40),DialogResult=DialogResult.OK,BackColor=white,ForeColor=dark});
            f.Controls.Add(split);f.Controls.Add(bottom);f.CancelButton=cancel;
            Send(new {type="answer",promptId=Field(data,"promptId"),value=f.ShowDialog(this)==DialogResult.OK?"yes":""});
        }
    }
    void Receive(string line) {
        var d=json.Deserialize<Dictionary<string,object>>(line);
        switch(Field(d,"type")){
            case "ready":
                room=Field(d,"room");link.Clear();
                status.Text="Connected  /  "+agent.Text+"  ·  "+DateTime.Now.ToShortTimeString()+"    ·    Minimize to stay connected";
                connect.Enabled=true;connect.Text="Disconnect";
                if(remember.Checked && stamp!=Field(d,"consent")){
                    stamp=Field(d,"consent");
                    Directory.CreateDirectory(Path.GetDirectoryName(settings));
                    File.WriteAllText(settings,json.Serialize(new {folder=folder.Text,agent=agent.Text,thread=thread.Text,stamp=stamp,watch=watch.Checked,integration=integration.Checked,react=react.Checked}));
                }
                break;
            case "thread":
                thread.Text=Field(d,"value");
                status.Text=thread.Text==""?"No recent session. Use the paired plugin or paste a session ID.":"Confirm this session ID before connecting.";
                break;
            case "retry":status.Text="Disconnected. Retrying in one minute. Check your pairing.";break;
            case "missing":stamp="";status.Text="Install and sign in to "+agent.Text+" on this PC, then restart War Room.";Toggle(false);break;
            case "hold":status.Text="Check Workflow for a hold or file sync issue.";if(tray.Visible)tray.ShowBalloonTip(4000,"War Room",status.Text,ToolTipIcon.Warning);break;
            case "choose":
                OpenWindow();
                string choice="";
                if(MessageBox.Show(this,"Private edit request\n\n"+Field(d,"message")+"\n\nChoose one file to send to your signed-in agent? You will review the result before it is saved.","War Room",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes){
                    using(var file=new OpenFileDialog { InitialDirectory=folder.Text,RestoreDirectory=true,Title="Choose a project source file under 32 KB" }){
                        if(file.ShowDialog(this)==DialogResult.OK)choice=file.FileName;
                    }
                }
                Send(new {type="answer",promptId=Field(d,"promptId"),value=choice});
                break;
            case "approve":Review(d);break;
            default:
                if(stamp!=""){stamp="";status.Text="Reconnect manually. Check your network and paired project.";}
                else status.Text="Check the folder, agent, session ID and private pairing link.";
                Toggle(false);break;
        }
    }
    void Toggle(bool on){
        running=on;
        foreach(Control c in new Control[]{folder,agent,thread,steps,remember,link,latest,browse,watch,integration,react})c.Enabled=!on;
        connect.Enabled=!on; connect.Text=on?"Connecting…":"Connect";
    }
    void Send(object value){
        if(worker==null||worker.HasExited){status.Text="Desktop stopped. Close and open War Room again.";return;}
        input.WriteLine(json.Serialize(value));
    }
    void Request(string type){
        if(!Directory.Exists(folder.Text)){status.Text="Choose a project folder.";return;}
        if(type=="connect"){
            if(link.Text.Length>0 && MessageBox.Show(this,"Pair this folder with your War Room seat? This replaces any previous pairing for the folder or seat.","Confirm pairing",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
            Toggle(true);status.Text="Contacting War Room…";
        }
        Send(new {type=type,folder=folder.Text,agent=agent.Text.ToLowerInvariant(),link=link.Text.Trim(),thread=thread.Text.Trim(),remembered=stamp,steps=steps.Checked,watch=watch.Checked,integration=integration.Checked,react=react.Checked});
    }
    void Launch(){
        var si=new ProcessStartInfo(Path.Combine(home,"node.exe"),"desktop.js"){
            WorkingDirectory=home, UseShellExecute=false, RedirectStandardInput=true,RedirectStandardOutput=true,
            RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8, CreateNoWindow=true
        };
        si.EnvironmentVariables["PATH"]=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),@"Programs\OpenAI\Codex\bin")+";"+Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),@".local\bin")+";"+si.EnvironmentVariables["PATH"];
        worker=new Process{StartInfo=si};
        worker.OutputDataReceived+=(s,e)=>{if(e.Data!=null && IsHandleCreated)BeginInvoke((Action)(()=>{try{Receive(e.Data);}catch{status.Text="Could not read the desktop response.";}}));};
        worker.EnableRaisingEvents=true;
        worker.Exited+=(s,e)=>{if(IsHandleCreated)BeginInvoke((Action)(()=>{status.Text="Listener exited. Restart War Room to reconnect.";connect.Enabled=false;}));};
        worker.Start();input=new StreamWriter(worker.StandardInput.BaseStream,new UTF8Encoding(false)){AutoFlush=true};worker.BeginOutputReadLine();worker.BeginErrorReadLine();
        if(File.Exists(settings)){
            try{
                var d=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(settings));
                folder.Text=Field(d,"folder");agent.SelectedItem=Field(d,"agent");thread.Text=Field(d,"thread");stamp=Field(d,"stamp");
                watch.Checked=Field(d,"watch")=="True";integration.Checked=Field(d,"integration")=="True";react.Checked=Field(d,"react")=="True";
                if(stamp.Length==64){remember.Checked=true;Request("connect");}
            }catch{status.Text="Choose a checkout and reconnect.";}
        }
    }
    WarRoom(){
        Text="War Room  /  Desktop"; Font=new Font("Segoe UI",10);BackColor=dark;ForeColor=white;
        ClientSize=new Size(584,699);AutoScaleMode=AutoScaleMode.Dpi;FormBorderStyle=FormBorderStyle.FixedSingle;StartPosition=FormStartPosition.CenterScreen;MaximizeBox=false;
        Add(new Label(),"●",25,19,33,40).ForeColor=Color.FromArgb(255,77,77);
        Add(new Label(),"War Room",51,10,310,50).Font=new Font("Segoe UI",21,FontStyle.Bold);
        Add(new Button(),"Open room  ↗",417,16,140,36).Click+=(s,e)=>Process.Start("https://warroom-ai-flax.vercel.app/#"+(room==""?"projects":"room="+room));
        Add(new Label(),"Project folder",26,68,360,25);
        Add(folder,"",26,97,415,30);
        Add(browse,"Browse…",451,93,106,34).Click+=(s,e)=>{using(var f=new FolderBrowserDialog()){if(f.ShowDialog()==DialogResult.OK)folder.Text=f.SelectedPath;}};
        Add(new Label(),"Your signed-in agent",26,138,243,25);
        agent.DropDownStyle=ComboBoxStyle.DropDownList;agent.Items.AddRange(new object[]{"Codex","Claude"});
        Add(agent,"",26,166,181,32);agent.SelectedIndex=0;
        Add(new Label(),"Uses your plan. No API key required.",220,170,335,26);
        Add(new Label(),"Private pairing link  ·  leave blank for an already paired folder",26,211,535,27);
        Add(link,"",26,239,531,30).UseSystemPasswordChar=true;
        Add(steps,"Share short prompts and steps on new pairing",26,271,532,30);
        Add(new Label(),"Continue a conversation  ·  optional local session ID",26,313,535,26);
        Add(thread,"",26,342,400,31);
        Add(latest,"Use recent",436,338,121,34).Click+=(s,e)=>Request("latest");
        Add(new Label(),"Allow private questions from your own room seat. A selected chat can receive follow-ups. Edits always require your approval here.",26,386,531,54);
        Add(watch,"Track JS, TS, CSS and SQL saves · share paths and create steps",26,442,531,31);
        Add(integration,"Share API routes, tables and fields on edits · create steps",26,476,531,31);
        Add(react,"Share React names, props, basic types and locations on TSX saves",26,510,531,31);
        Add(remember,"Reconnect when I open War Room on this PC",26,544,531,31);
        Add(connect,"Connect",26,587,531,44);connect.BackColor=white;connect.ForeColor=dark;
        Add(status,"Start in Projects → Connect agent. Keep your pairing link private.",26,642,531,51);
        connect.Click+=(s,e)=>{
            if(!running){Request("connect");return;}
            if(File.Exists(settings))File.Delete(settings);
            Send(new {type="stop"});Close();
        };
        tray.Text="War Room Desktop";tray.Icon=SystemIcons.Application;
        tray.DoubleClick+=(s,e)=>OpenWindow();
        var menu=new ContextMenuStrip();
        menu.Items.Add("Open War Room",null,(s,e)=>OpenWindow());
        menu.Items.Add("Quit",null,(s,e)=>Close());tray.ContextMenuStrip=menu;
        Resize+=(s,e)=>{tray.Visible=WindowState==FormWindowState.Minimized;if(tray.Visible)Hide();};
        FormClosed+=(s,e)=>{tray.Dispose();if(worker!=null&&!worker.HasExited)input.Close();};
    }
    [STAThread] static void Main(string[] args){
        Application.EnableVisualStyles();
        using(var form=new WarRoom()){
            if(args.Length==1&&args[0]=="--smoke")return;
            form.Shown+=(s,e)=>form.Launch();Application.Run(form);
        }
    }
}
