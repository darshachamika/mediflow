"use client";
import { useRef, useState, type FormEvent } from "react";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, updateProfile, type User } from "firebase/auth";

const directory = "https://nhsl.health.gov.lk/web/index.php?Itemid=213&id=153&lang=en&option=com_content&view=article";
export function Notice(){
  return <div className="independent">Independent project inspired by the National Hospital of Sri Lanka, Colombo. Tokens apply only here. Use fictional records only. <a href={directory} target="_blank" rel="noopener noreferrer">Official hospital contacts ↗</a></div>
}
export function Access({configured}:{configured:boolean}){
  const [mode,setMode]=useState<"login"|"register"|"reset">("login");
  const [visible,show]=useState(false), [message,say]=useState(""), [busy,working]=useState(false);
  const reset=mode==="reset",register=mode==="register";
  function change(next:typeof mode){setMode(next);show(false);say("")}
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const fields=new FormData(e.currentTarget),email=String(fields.get("email")).trim(),password=String(fields.get("password"));
    if(!configured)return say("Sign-in is currently unavailable.");
    working(true);say("");
    try{
      const auth=getAuth();
      if(reset){
        await sendPasswordResetEmail(auth,email);
        say("If this address has an account, check your inbox and spam folder for a reset link.");
      }else if(register){
        if(password!==fields.get("confirm"))return say("The passwords do not match.");
        const result=await createUserWithEmailAndPassword(auth,email,password);
        await sendEmailVerification(result.user);
      }else await signInWithEmailAndPassword(auth,email,password);
    }catch(error){
      const code=(error as {code?:string}).code;
      say(code==="auth/too-many-requests"?"Please wait before trying again.":code==="auth/network-request-failed"?"Check your connection and try again.":register?"Could not create the account. Try signing in or resetting your password.":reset?"Could not send the link. Check the address and try again.":"Sign-in failed. Check your email and password or reset your password.");
    }finally{working(false)}
  }
  return <div className="arrival">
    <section className="illustration">
      <div><small>COLOMBO &nbsp; / &nbsp; OUTPATIENT SERVICES</small>
      <h1>Your visit,<br/>step by step.</h1>
      <p>Get an OPD token, follow your place in the queue and find your published results.</p></div>
      <img src="/suwadora/colombo.svg" alt="Illustration of a Colombo hospital veranda framed by palms and flowers"/>
    </section>
    <section className="access">
      <small>SUWADORA &nbsp; / &nbsp; ACCOUNT</small>
      <h2>{reset?"Reset password":register?"Create a patient account":"Welcome back"}</h2>
      <p>{reset?"Enter your account email to request a reset link.":register?"Verify your email to activate patient access. Staff accounts are assigned separately.":"Sign in with your patient or staff account."}</p>
      <form onSubmit={submit} aria-label={reset?"Reset password":register?"Sign up":"Sign in"}>
        <label>Email<input type="email" name="email" autoComplete="username" required placeholder="you@example.com"/></label>
        {!reset&&<><div className="pass"><label>Password<input type={visible?"text":"password"} name="password" required minLength={register?10:1} autoComplete={register?"new-password":"current-password"} placeholder={register?"At least 10 characters":"Enter password"}/></label>
        <button type="button" className="plain" aria-pressed={visible} onClick={()=>show(!visible)}>{visible?"Hide":"Show"}</button></div>
        {register?<label>Confirm password<input name="confirm" type="password" autoComplete="new-password" required/></label>:<button type="button" className="plain" onClick={()=>change("reset")}>Forgot password?</button>}</>}
        {message&&<p role="status">{message}</p>}
        <button type="submit" disabled={busy}>{busy?"Please wait…":reset?"Send reset link":register?"Create account":"Sign in"}</button>
      </form>
      <button type="button" className="plain" disabled={busy} onClick={()=>change(mode==="login"?"register":"login")}>{register||reset?"← Back to sign in":"New patient? Sign up"}</button>
    </section>
  </div>
}

export function Activate({user,retry}:{user:User;retry:()=>void}){
  const [note,set]=useState(""),[busy,wait]=useState(false);
  async function verify(resend:boolean){
    wait(true);
    try{
      await user.reload();
      if(user.emailVerified){await user.getIdToken(true); retry()}
      else if(resend){await sendEmailVerification(user);set("Verification link sent.")}
      else set("Your email is still unverified. Check your inbox and spam folder.")
    }catch{set("Please wait a moment and try again.")}finally{wait(false)}
  }
  return <section className="access activation"><h2>Verify your email</h2><p>Open the link sent to {user.email}, then return here to activate patient access.</p>
    <button disabled={busy} onClick={()=>verify(false)}>I verified my email</button>
    <button className="plain" disabled={busy} onClick={()=>verify(true)}>Resend link</button><p role="status">{note}</p></section>
}

export function Account({user,role,id}:{user:User;role:string;id:number}){
  const box=useRef<HTMLDialogElement>(null);
  const [name,rename]=useState(user.displayName||""),[note,set]=useState(""),[busy,wait]=useState(false);
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();wait(true);
    try{await updateProfile(user,{displayName:name.trim()||null});set("Profile saved.")}
    catch{set("Unable to save your profile. Try again.")}finally{wait(false)}
  }
  return <><button onClick={()=>box.current?.showModal()}>My profile</button>
    <dialog className="profile" ref={box} aria-label="My profile">
      <button className="plain" onClick={()=>box.current?.close()}>Close ×</button>
      <h2>My profile</h2><p>{role} · ID {id}</p><p>{user.email}</p>
      <form onSubmit={save}><label>Display name<input value={name} maxLength={60} placeholder="Use a nickname" onChange={e=>rename(e.target.value)}/></label>
      <button disabled={busy}>Save profile</button></form><p role="status">{note}</p>
    </dialog></>
}
