# DMPK scientist: run a PK analysis you can defend

> Take a concentration-time file to a non-compartmental parameter table and plots whose method and code you have checked, then export the report

This walkthrough is for DMPK and PK scientists who want a non-compartmental
analysis (NCA) they can stand behind. BioAgent has no PK-specific screen: you use
the same task tools as for any analysis, and agree the method before it runs,
then check the code behind every number. You'll end up with a parameter table,
concentration-time plots and a report you can share.

The example uses a simple synthetic study: 12 subjects given a single oral
dose, with plasma concentrations sampled at 10 time points over 24 hours, saved
as `pk_study.csv` with one row per sample (`subject`, `time_h`, `conc_ng_mL`,
`dose_mg`). Swap in your own data.

## 1. Upload your concentration-time data

Start a task in your project with **+ Task**. Select **+** in the message
box and choose **Upload files**, or drag the CSV onto the message box. The
file shows as a chip in the message box. Keep one row per sample and give
the columns clear names with units, so BioAgent doesn't have to guess.

See [Bring in your data](/docs/data/bring-in-your-data).

## 2. Ask for the analysis

Say which parameters you want, how to compute them and what to plot. Naming
the AUC method and how to choose the terminal phase up front saves a round
of questions.

```text
Run a non-compartmental analysis on pk_study.csv. It has one row per
sample: subject, time_h, conc_ng_mL and dose_mg (single oral dose).
For each subject, report Cmax, Tmax, AUC0-t, AUC0-inf, terminal
half-life and apparent clearance, then summarize by geometric mean and
CV%. Use linear-up/log-down for AUC and tell me which points you used
for the terminal slope. Plot individual and mean concentration-time
curves on linear and log scales, and write a report with the parameter
table and plots.
```

Press Enter or select **Send**.

## 3. Agree the method in the plan

If something would change the result, such as how to treat samples below
the limit of quantification, BioAgent asks first. Pick an option for each
question, or select **Other** and type your own, then select **Submit**.
For a multi-step analysis like this one, BioAgent then shows a plan and asks
**Does this plan look good to you?** Check that it names your AUC method
and terminal-phase rule, then select **Yes, proceed with the plan**, or type
what you want changed and press Enter.

See [Run a task](/docs/tasks/run-a-task#review-and-approve-the-plan).

## 4. Follow the run

A status line under your message shows what BioAgent is doing, and the
**To-dos** panel ticks off each step. If you spot a problem, type in the
message box and press Enter. BioAgent reads your message when it finishes its
current step and adjusts, so you don't have to start over.

## 5. Read the parameter table and plots

When the report is ready, select **Click to view full report** to open it
beside the chat. The table and plot files are also listed in **Results**;
select one to open it in a tab, and select a plot (**Click to enlarge**) to
see it full screen. Look at the log-scale plots first: they show whether
the terminal phase BioAgent used looks right for each subject. If you ask
for the plots as SVG, you can fix an axis label or a color yourself in the
figure editor; see [Edit a figure](/docs/tasks/review-results#edit-a-figure).

See [Review and check results](/docs/tasks/review-results#open-results-beside-the-chat).

## 6. Check the code behind each number

Select **Show traces** above the answer, then select a step to open it in a
tab. The **Input** card shows the code that ran and the **Output** card
shows what came back. To go from a file to the step that made it, select
**View source in trace** on the file's row in **Results**. The code itself
is saved as Jupyter notebooks in the **execution\_trace** folder in
**Results**; select one to read its cells and outputs.

See [Check the code](/docs/tasks/review-results#check-the-code).

## 7. Ask a follow-up

Send your next question in the same task, and BioAgent builds on the
analysis it has already done. For a second opinion on the method, select
**Review** under the latest answer to have a separate agent critique it.

```text
For subject 7 the terminal phase looks short. Show the points you used
for lambda-z and the adjusted R², and flag every subject where the
extrapolated part of AUC0-inf is more than 20%.
```

See [Scientific review](/docs/features/scientific-review).

## 8. Export the report

In the report's tab, select **Export** and choose **Save as Word** or
**Save as PDF**. **Save as PDF** opens your browser's print dialog, where
you choose to save as PDF. To keep the code with the report, open the
**Download** menu in the **Results** header and choose **Execution
Trace** for a ZIP of the task's notebooks.

## FAQs

> [accordion] Does BioAgent have a dedicated PK or NCA tool?
>
> No. BioAgent writes and runs the analysis code for you in notebooks. That's
> why it pays to agree the method in the plan and to check the code in
> **Show traces** before you rely on the numbers.

> [accordion] Can I rerun the analysis outside BioAgent?
>
> Yes. Open the **Download** menu in the **Results** header and choose
> **Execution Trace**. You get a ZIP of the Jupyter notebooks the task ran,
> which you can open and rerun in your own environment.

> [accordion] Can I fit a compartmental model as well?
>
> Ask for it in your first message or as a follow-up, and say which model
> you want. Check the model and its fit in the plan and the trace, as you
> would for the NCA.

## Related guides

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Answer BioAgent's questions, approve its plan and steer the run.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find a task's files, check its code and export reports.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files and attach them to a task.

> [card] [Scientific review](/docs/features/scientific-review)
>
> Ask a second agent to critique a finished answer.
